import { normalizeWorkoutType } from "../src/types/health";
import { AdbClient, sleep, type UiNode } from "./collector/adbClient";
import { collectedSport, parsePage, parseWorkoutDetail, uiDate } from "./collector/huaweiParser";
import { acquireDevice } from "./scheduler";
import { dbPath, records, saveHistory, settings, transaction, upsert } from "./db";
import { exportSnapshot } from "./exportSnapshot";
import { publishSnapshotToGitHub } from "./publish-pages";
import { day, validDate, type Table } from "../src/types/health";

const [start,end, ...options] = process.argv.slice(2);
const requested = options.filter(option=>option !== "--publish");
if (!validDate(start) || !validDate(end) || start > end || end > day()) throw Error("请输入有效的历史起止日期 YYYY-MM-DD");
const c = new AdbClient(settings());
const read = async () => (await c.nodes()).filter(n=>n.package==="com.huawei.health");
const after = async (n:UiNode) => { await c.tap(n); await sleep(500); return read(); };
const isHome = (ns:UiNode[])=>ns.some(n=>n.text==="今日" && n.resourceId.endsWith("/content"));
async function home(){
  for(let i=0;i<9;i++){
    const ns=await read();
    if(isHome(ns)) return ns;
    const goalClose=ns.find(n=>n.resourceId.endsWith("/goal_setting_cancel"));
    if(goalClose){await c.tap(goalClose);continue}
    if(!ns.length) await c.shell("monkey","-p","com.huawei.health","1");
    else await c.back();
    await sleep(550);
  }
  throw Error("未返回健康首页");
}
async function openCard(name:string){
  let ns=await home();
  for(let i=0;i<5;i++){
    const entry=ns.find(n=>n.text===name || n.description===name || (name==="步数" && n.resourceId.endsWith("/step_text")));
    if(entry) return after(entry);
    if(!isHome(ns)) throw Error("卡片定位时离开首页");
    await c.swipe(false); ns=await read();
  }
  throw Error("未找到 "+name);
}
function header(ns:UiNode[]) {
  if(isHome(ns)) return;
  const heart=ns.find(n=>n.resourceId.includes("CalendarSection_timeText"));
  if(heart) return heart;
  return ns.find(n=>/^(?:\d{4}年)?\d{1,2}月\d{1,2}日(?:\s*(?:周|星期)[一二三四五六日天])?$/.test(n.text.trim()));
}
async function selectDate(ns:UiNode[], date:string){
  const h=header(ns);
  if(!h) throw Error("缺少日期标题 "+ns.map(n=>n.text).filter(Boolean).slice(0,15).join("|"));
  if(uiDate(h.text,day())===date) return ns;
  const previous=ns.find(n=>n.description==="前一天" || n.text==="前一天");
  if(previous && uiDate(h.text,day())===day(1,new Date(date+"T12:00:00"))){
    ns=await after(previous);
    if(uiDate(header(ns)?.text??"",day())===date) return ns;
    throw Error("前一天按钮未切换到 "+date);
  }
  ns=await after(h);
  const [y,m,d]=date.split("-").map(Number);
  let signature="";
  for(let i=0;i<36;i++){
    if(isHome(ns) || !ns.some(n=>n.text==="选择时间" || n.description==="选择时间")) throw Error("日期选择器未打开");
    const current=ns.map(n=>n.text+n.description+n.bounds).join("|");
    if(current===signature) throw Error("日期选择器已到边界 "+date);
    signature=current;
    const calendar=ns.slice(ns.findIndex(n=>n.text==="选择时间" || n.description==="选择时间"));
    const months=calendar.filter(n=>/^\d{4}年\d{1,2}月$/.test(n.text));
    const title=months.find(n=>n.text===y+"年"+m+"月");
    const next=months.filter(n=>title && n.centerY>title.centerY).sort((a,b)=>a.centerY-b.centerY)[0];
    const named=ns.find(n=>n.description===m+"月"+d+"日" && title && n.centerY>title.centerY && n.centerY<(next?.centerY??Infinity));
    const numbered=calendar.filter(n=>title && n.centerY>title.centerY && n.centerY<(next?.centerY??Infinity) && n.text===String(d));
    const cell=named ?? numbered.at(-1);
    if(cell){
      ns=await after(cell);
      for(let j=0;j<4;j++){
        const got=header(ns);
        if(got && uiDate(got.text,date)===date && !ns.some(n=>n.text==="选择时间")) return ns;
        await sleep(500); ns=await read();
      }
      throw Error("选择后未能确认 "+date+"；标题 "+header(ns)?.text+"；控件 "+cell.bounds+" "+ns.map(n=>n.text).filter(Boolean).slice(0,10).join("|"));
    }
    const latest=months.at(-1)?.text.match(/(\d+)年(\d+)月/);
    const earlier=latest ? y*12+m<=Number(latest[1])*12+Number(latest[2]) : date<(uiDate(h.text,day())??day());
    await c.swipe(earlier); ns=await read();
  }
  throw Error("日历中未找到 "+date);
}
const kinds={sleep:"睡眠",heart:"心脏健康",diet:"饮食记录",steps:"步数",rings:"活动记录",workout:"运动记录"} as const;
type Kind=keyof typeof kinds;
function saveDaily(table:Exclude<Table,"workouts">,date:string,data:Record<string,string|number>){
  const existing=records(date,date)[0]?.[table];
  const changed=Object.fromEntries(Object.entries(data).filter(([key,value])=>!existing || !Object.is(Reflect.get(existing,key),value)));
  if(Object.keys(changed).length) upsert(table,date,changed,"adb");
}

async function collectRings(ns:UiNode[]){
  const saved=new Map(records(start,end).map(d=>[d.date,d.daily_activity]));
  for(let week=0;week<540;week++){
    const cells=ns.filter(n=>/^\d{1,2}月\d{1,2}日星期[一二三四五六日]/.test(n.description));
    const dates=cells.flatMap(node=>{
      const date=uiDate(node.description,day());
      return date ? [{node,date}] : [];
    });
    if(!dates.length) throw Error("未找到活动记录的周日期");
    for(const {node,date} of dates){
      if(date<start || date>end || saved.get(date)?.ring_kcal!=null) continue;
      ns=await after(node);
      const heading=ns.find(n=>n.resourceId.endsWith("/tv_active_record_date"));
      if(uiDate(heading?.text??"",day())!==date) throw Error("活动记录日期不符 "+date);
      const data:Record<string,number>={};
      const fields:Record<string,string>={活动热量:"ring_kcal",锻炼时长:"active_minutes",活动小时数:"activity_hours"};
      for(const [index,label] of ns.entries()){
        if(!label.resourceId.endsWith("/htv_item_title") || !fields[label.text]) continue;
        const content=ns.slice(index+1).find(n=>n.resourceId.endsWith("/htv_item_content"));
        const value=content?.text.match(/^([\d,.]+)\s*\//)?.[1];
        if(value) data[fields[label.text]]=Number(value.replaceAll(",",""));
      }
      if(!Object.keys(data).length) throw Error("未读取活动圆环 "+date);
      saveDaily("daily_activity",date,data);
      console.log("rings",date,Object.keys(data).join("、"));
    }
    if(dates.some(({date})=>date<=start)) return;
    const previous=ns.find(n=>n.resourceId.endsWith("/active_record_arrow_left"));
    if(!previous) throw Error("未找到活动记录上一周入口");
    ns=await after(previous);
  }
  throw Error("活动记录超过可遍历的范围");
}

async function run(kind:Kind){
  let ns=await openCard(kinds[kind]);
  if(kind==="rings"){
    await collectRings(ns);
    return;
  }
  if(kind==="workout"){
    const seen=new Set<string>(), skipped=new Set<string>();
    const saved=new Map(records(start,end).flatMap(d=>d.workouts.map(w=>[[d.date,w.start_time,normalizeWorkoutType(w.type ?? "")].join(" "),w] as const)));
    const size=(await c.shell("wm","size")).match(/\d+x(\d+)\s*$/);
    if(!size) throw Error("无法读取运动列表屏幕高度");
    const height=Number(size[1]);
    let previous="";
    for(let i=0;i<1000;i++){
      const dates=ns.filter(n=>n.resourceId.endsWith("_child_item_date") && n.centerY<height*0.95);
      if(!dates.length) throw Error("运动列表未加载");
      let opened=false;
      for(const n of dates){
        const date=uiDate(n.text,day());
        if(!date||date<start||date>end) continue;
        const type=ns.find(t=>t.resourceId.endsWith("_chief_sport_type_text")&&Math.abs(t.centerY-n.centerY)<10);
        const project=type && collectedSport(type.text);
        if(!type || !project) continue;
        const time=ns.find(t=>t.resourceId.endsWith("_left_date_text")&&Math.abs(t.centerY-n.centerY)<10);
        if(!time) throw Error("缺少运动开始时间");
        const clock=time.text.match(/^(上午|下午)?(\d{1,2}):(\d{2})$/);
        if(!clock) throw Error("运动列表项目或时间无法识别 "+date);
        const hour=clock[1] ? Number(clock[2])%12+(clock[1]==="下午"?12:0) : Number(clock[2]);
        const key=[date,String(hour).padStart(2,"0")+":"+clock[3],project].join(" ");
        if(seen.has(key)||skipped.has(key)) continue;
        const existing=saved.get(key);
        if(existing){
          const sameRow=(item:UiNode)=>item.centerY>=n.centerY && item.centerY<n.centerY+80;
          const unit=ns.find(item=>sameRow(item)&&item.resourceId.endsWith("_chief_sport_data_unit"));
          const value=ns.find(item=>sameRow(item)&&item.resourceId.endsWith("_chief_sport_data_text"));
          if(existing.distance_km==null && unit?.text==="公里" && value && /^\d+(?:\.\d+)?$/.test(value.text))
            upsert("workouts",date,{start_time:existing.start_time,type:project,distance_km:Number(value.text)},"adb");
          seen.add(key);
          continue;
        }
        let detail=await after(type);
        const tab=detail.find(n=>n.text==="详情");
        if(tab && !detail.some(n=>n.resourceId.endsWith("/track_detail_showtime"))) detail=await after(tab);
        const record=parseWorkoutDetail(detail);
        if(!record && detail.some(n=>n.resourceId.endsWith(":id/action_bar_title") && !collectedSport(n.text))){
          skipped.add(key);
          await c.back(); await sleep(600); ns=await read();
          opened=true;
          break;
        }
        if(!record || [record.date,record.data.start_time,normalizeWorkoutType(String(record.data.type))].join(" ")!==key) throw Error("运动详情日期不符 "+key);
        upsert("workouts",date,record.data,"adb"); seen.add(key);console.log(kind,key);
        await c.back(); await sleep(600); ns=await read();
        opened=true;
        break;
      }
      if(opened) continue;
      const sig=ns.filter(n=>/_child_item_date|_left_date_text/.test(n.resourceId)).map(n=>n.text).join(",");
      if(dates.some(n=>(uiDate(n.text,day())??end)<start)){
        transaction(()=>{
          const observed=new Map(records(start,end).map(d=>[d.date,d]));
          for(let date=end; date>=start; date=day(-1,new Date(date+"T12:00:00"))){
            const current=observed.get(date);
            const count=[...seen].filter(key=>key.startsWith(date+" ")).length;
            if(current?.history?.workout_minutes==null && current?.history?.workout_count!==count)
              saveHistory(date,{...current?.history,workout_count:count});
          }
        });
        return;
      }
      if(sig===previous) throw Error("运动列表停在 "+dates.at(-1)?.text+"，尚未确认范围起点");
      previous=sig;
      const x=String(Math.round(dates[0].centerX));
      await c.shell("input","swipe",x,String(Math.round(height*0.75)),x,String(Math.round(height*0.48)),"700");
      ns=await read();
    }
    throw Error("运动列表未遍历完毕");
  }
  const saved=new Map(records(start,end).map(d=>[d.date,d]));
  for(let date=end;date>=start;date=day(-1,new Date(date+"T12:00:00"))){
    const existing=saved.get(date);
    if(kind==="heart" && existing?.daily_heart_rate?.min_bpm!=null && existing.daily_heart_rate.max_bpm!=null) continue;
    if(kind==="steps" && existing?.daily_activity?.steps!=null) continue;
    if(kind==="sleep" && existing?.daily_sleep?.total_minutes!=null && existing.daily_sleep.breathing_quality!=null && existing.daily_sleep.deep_pct!=null && existing.daily_sleep.light_pct!=null && existing.daily_sleep.rem_pct!=null) continue;
    if(kind==="diet" && existing?.daily_activity?.total_kcal!=null && existing.daily_activity.active_kcal!=null &&
      existing?.daily_diet?.intake_kcal!=null && existing.daily_diet.resting_kcal!=null) continue;
    if(!header(ns)){await sleep(1200);ns=await read()}
    try {
      ns=await selectDate(ns,date);
    } catch(error) {
      console.warn("重新打开"+kinds[kind]+"并核对日期",date,String(error));
      ns=await openCard(kinds[kind]);
      if(!header(ns)){await sleep(1100);ns=await read()}
      ns=await selectDate(ns,date);
    }
    const mode=kind==="steps"?"activity":kind;
    if(kind==="diet"){
      // The WebView can update the heading before replacing the previous day's totals.
      await sleep(1000);
      ns=await read();
      for(let i=0;i<8 && !ns.some(n=>/碳水/.test(n.text+n.description));i++){
        await sleep(600); ns=await read();
      }
      if(uiDate(header(ns)?.text??"",day())!==date) throw Error("饮食日期发生变化");
    }
    const data=parsePage(mode,ns);
    if(kind==="steps"){
      const count=ns.find(n=>n.resourceId.endsWith("/detail_markview_data"))?.text.replaceAll(",","");
      if(count && /^\d+$/.test(count)) data.steps=Number(count);
    }
    if(kind==="sleep"){
      if(ns.some(n=>n.resourceId.endsWith("/day_time_period") && n.text==="零星小睡") && data.nap_minutes!=null) data.total_minutes=data.nap_minutes;
      const more=ns.find(n=>[n.text,n.description].some(t=>/^(更多分析|展开详情|展开)$/.test(t.trim())));
      if(more){
        let expanded=await after(more); Object.assign(data,parsePage("sleep",expanded));
        const expand=expanded.find(n=>[n.text,n.description].some(t=>/^(展开详情|展开)$/.test(t.trim())));
        if(expand){expanded=await after(expand);Object.assign(data,parsePage("sleep",expanded))}
        if(data.sleep_hrv==null || data.breathing_quality==null){await c.swipe(false);Object.assign(data,parsePage("sleep",await read()))}
        if(!header(expanded) && !isHome(expanded)){await c.back();await sleep(400)}
        ns=await read();
        if(!header(ns) && !isHome(ns)){await c.swipe(true);ns=await read()}
      }
    }
    if(kind==="heart"){
      const range=ns.find(n=>n.resourceId.endsWith("HStatItem_value_0"))?.text.match(/^(\d+)\s*[-–]\s*(\d+)$/);
      if(range){data.min_bpm=+range[1];data.max_bpm=+range[2]}
    }
    if(kind==="diet"){
      const anchor=ns.findIndex(n=>n.text==="总消耗");
      if(anchor>=0){
        const intake=ns.findIndex((n,i)=>i>anchor && n.text==="总摄入");
        const display=ns.slice(anchor+1,intake<0?undefined:intake).find(n=>/^[\d,]+$/.test(n.text));
        let energy=ns;
        if(!energy.some(n=>n.text.startsWith("静息热量："))) energy=await after(ns[anchor]);
        if(uiDate(header(energy)?.text??"",day())!==date) throw Error("饮食消耗日期不符 "+date);
        const values=new Map(energy.flatMap(n=>{
          const match=n.text.match(/^(活动热量|静息热量)[：:]\s*([\d,]+)\s*千卡$/);
          return match ? [[match[1],Number(match[2].replaceAll(",",""))] as const] : [];
        }));
        const active=values.get("活动热量"), resting=values.get("静息热量");
        if(resting!=null) data.resting_kcal=resting;
        if(display) saveDaily("daily_activity",date,{total_kcal:Number(display.text.replaceAll(",","")),...(active==null?{}:{active_kcal:active})});
        ns=energy;
      }
    }
    if(Object.keys(data).length) saveDaily(({steps:"daily_activity",heart:"daily_heart_rate",sleep:"daily_sleep",diet:"daily_diet"} as const)[kind],date,data);
    else if(!ns.some(n=>/暂无数据|无数据|没有记录/.test(n.text))) throw Error("未识别指标 "+date);
    console.log(kind,date,Object.keys(data).join("、"));
    if(!header(ns)) ns=await openCard(kinds[kind]);
  }
}
const release = acquireDevice(dbPath);
let launched=false;
try{
  if(!(await c.status()).online && c.config.autoLaunchEmulator){await c.power("launch_player");launched=true}
  await c.waitBoot();
  for(const kind of requested.length?requested:Object.keys(kinds)){
    if(!(kind in kinds)) throw Error("未知项目 "+kind);
    await run(kind as Kind);
  }
  if(options.includes("--publish")){
    const result=publishSnapshotToGitHub();
    console.log(result.message);
  }else console.log("已导出 "+exportSnapshot().count+" 天网页快照");
} finally {
  try { await home(); if(launched&&c.config.autoCloseEmulator) await c.power("shutdown_player"); }
  finally { release(); }
}

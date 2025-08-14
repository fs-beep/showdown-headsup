import React, { useMemo, useState } from "react";
import { Interface } from "ethers";

const RPC = "https://carrot.megaeth.com/mafia/rpc/203gha2ymvvv8531d14umthkq9ug0ct7z3b8am7b";
const CONTRACT = "0xae2afe4d192127e6617cfa638a94384b53facec1";
const TOPIC0 = "0xccc938abc01344413efee36b5d484cedd3bf4ce93b496e8021ba021fed9e2725";
const MAX_SPAN = 100_000;
const MIN_DATE = "2025-07-25";
const SHOWDOWN_LOGO = "/images/showdown_small.jpg";
const SHOWDOWN_BANNER = "/images/showdown_large.jpeg";

const iface = new Interface([
  "event GameResultEvent(uint256 gameNumber,string gameId,string startedAt,string winningPlayer,string winningClasses,string losingPlayer,string losingClasses,string gameLength,string endReason)"
]);

const hx = (n:number)=>"0x"+n.toString(16);
const startEpoch = (s?:string)=> s? Math.floor(new Date(`${s}T00:00:00`).getTime()/1000):undefined;
const endEpoch   = (s?:string)=> s? Math.floor(new Date(`${s}T23:59:59`).getTime()/1000):undefined;
const fmtDate=(d:Date)=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;

async function rpc(body:any, tries=4, base=220){
  let last:any;
  for(let i=0;i<tries;i++){
    try{
      const r=await fetch(RPC,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
      if(!r.ok){ if(r.status===429||r.status>=500) throw new Error("HTTP "+r.status); }
      const j=await r.json();
      if(Array.isArray(j)){ const e=j.find(x=>x?.error); if(e) throw new Error(e.error?.message||"batch error"); }
      else if(j?.error) throw new Error(j.error?.message||"rpc error");
      return j;
    }catch(e){ last=e; await new Promise(res=>setTimeout(res, Math.round(base*Math.pow(1.6,i)+Math.random()*100))); }
  }
  throw last||new Error("rpc failed");
}

async function blockByTag(tag:"earliest"|"latest"|string){ const j=await rpc({jsonrpc:"2.0",id:1,method:"eth_getBlockByNumber",params:[tag,false]}); const b=j?.result; if(!b) throw new Error("block not found: "+tag); return {num:parseInt(b.number,16), ts:parseInt(b.timestamp,16)}; }
const earliest=()=>blockByTag("earliest");
const latest=()=>blockByTag("latest");
const blockByNum=(n:number)=>blockByTag(hx(n));

async function findAtOrAfter(ts:number){ const e=await earliest(), L=await latest(); if(ts<=e.ts) return e.num; if(ts>L.ts) return L.num; let lo=e.num, hi=L.num; while(lo<hi){ const mid=lo+Math.floor((hi-lo)/2); const b=await blockByNum(mid); if(b.ts>=ts) hi=mid; else lo=mid+1; } return lo; }
async function findAtOrBefore(ts:number){ const e=await earliest(), L=await latest(); if(ts<e.ts) return e.num; if(ts>=L.ts) return L.num; let lo=e.num, hi=L.num; while(lo<hi){ const mid=lo+Math.floor((hi-lo+1)/2); const b=await blockByNum(mid); if(b.ts<=ts) lo=mid; else hi=mid-1; } return lo; }

const ranges=(a:number,b:number)=>{ const out:{from:number;to:number}[]=[]; for(let s=a;s<=b;){ const e=Math.min(s+MAX_SPAN-1,b); out.push({from:s,to:e}); s=e+1; } return out; };

async function getLogs(from:number,to:number){
  try{ const j=await rpc({jsonrpc:"2.0",id:1,method:"eth_getLogs",params:[{fromBlock:hx(from),toBlock:hx(to),address:CONTRACT,topics:[TOPIC0]}]},3,150); return j.result||[]; }catch{}
  let all:any[]=[]; const rs=ranges(from,to);
  for(let i=0;i<rs.length;i+=12){
    const batch=rs.slice(i,i+12).map((r,idx)=>({jsonrpc:"2.0",id:100+i+idx,method:"eth_getLogs",params:[{fromBlock:hx(r.from),toBlock:hx(r.to),address:CONTRACT,topics:[TOPIC0]}]}));
    const j=await rpc(batch,4,180); for(const r of j) all=all.concat(r.result||[]);
  }
  const uniq=new Map<string,any>(); for(const l of all){ uniq.set(`${l.transactionHash}-${parseInt(l.logIndex,16)}`,l); } return [...uniq.values()];
}

function decode(l:any){
  try{
    const p:any=iface.parseLog({topics:l.topics,data:l.data});
    if(!p||!p.args||p.args.length<9) return null;
    const a=p.args;
    return { blockNumber:parseInt(l.blockNumber,16), txHash:l.transactionHash, gameNumber:Number(a[0]?.toString?.()??a[0]), gameId:String(a[1]), startedAt:String(a[2]), winningPlayer:String(a[3]), winningClasses:String(a[4]), losingPlayer:String(a[5]), losingClasses:String(a[6]), gameLength:String(a[7]), endReason:String(a[8]) };
  }catch{ return null; }
}

export default function App(){
  const [player,setPlayer]=useState("megaflop");
  const [start,setStart]=useState(MIN_DATE);
  const [end,setEnd]=useState("");
  const [rows,setRows]=useState<any[]>([]);
  const [loading,setLoading]=useState(false);
  const [err,setErr]=useState<string|null>(null);

  const filtered=useMemo(()=>{
    const p=player.trim().toLowerCase();
    return rows
      .filter(r=>[r.winningPlayer,r.losingPlayer].some((x:string)=>x?.trim?.().toLowerCase()===p))
      .map(r=>({...r,result:r.winningPlayer.trim().toLowerCase()===p?"W":"L",opponent:r.winningPlayer.trim().toLowerCase()===p?r.losingPlayer:r.winningPlayer}))
      .sort((a,b)=>b.blockNumber-a.blockNumber);
  },[rows,player]);

  const stats=useMemo(()=>{
    const p=player.trim().toLowerCase();
    const w=rows.filter(r=>r.winningPlayer?.trim?.().toLowerCase()===p);
    const l=rows.filter(r=>r.losingPlayer?.trim?.().toLowerCase()===p);
    const wins=w.length, losses=l.length, total=wins+losses, winrate=total?wins/total:0;
    const cnt=new Map<string,number>(); for(const r of w){ const c=(r.winningClasses||'').trim(); if(c) cnt.set(c,(cnt.get(c)||0)+1); }
    let dom:null|string=null, best=0; cnt.forEach((v,k)=>{ if(v>best){best=v;dom=k;} });
    return {wins,losses,winrate,dominant:dom,domPct:wins?best/wins:0};
  },[rows,player]);

  const classStats=useMemo(()=>{
    const p=player.trim().toLowerCase(); const m=new Map<string,{w:number;l:number;t:number}>();
    for(const r of rows){
      if(r.winningPlayer?.trim?.().toLowerCase()===p){ const k=(r.winningClasses||"(unknown)").trim(); const s=m.get(k)||{w:0,l:0,t:0}; s.w++; s.t++; m.set(k,s); }
      else if(r.losingPlayer?.trim?.().toLowerCase()===p){ const k=(r.losingClasses||"(unknown)").trim(); const s=m.get(k)||{w:0,l:0,t:0}; s.l++; s.t++; m.set(k,s); }
    }
    return [...m.entries()].map(([klass,s])=>({klass,wins:s.w,losses:s.l,total:s.t,winrate:s.t?s.w/s.t:0})).sort((a,b)=>b.total-a.total||b.winrate-a.winrate);
  },[rows,player]);

  const classVsClass=useMemo(()=>{
    const set=new Set<string>(); const W:Record<string,Record<string,number>>={};
    for(const r of rows){
      const w=(r.winningClasses||'').trim(), l=(r.losingClasses||'').trim();
      if(!w||!l) continue; if(!w.includes('/')||!l.includes('/')) continue;
      set.add(w); set.add(l); W[w]??={}; W[w][l]=(W[w][l]??0)+1;
    }
    const classes=[...set].sort();
    const matrix=classes.map(rowClass=>{
      const cells=classes.map(colClass=>{
        if(rowClass===colClass) return { colClass, pct:null as number|null, wins:0, losses:0, total:0 };
        const a=W[rowClass]?.[colClass]??0, b=W[colClass]?.[rowClass]??0, total=a+b, pct= total? a/total : null;
        return { colClass, pct, wins:a, losses:b, total };
      });
      return { rowClass, cells };
    });
    return {classes, matrix};
  },[rows]);

  // Heads-up with class pairs
  const headsUp=useMemo(()=>{
    const p=player.trim().toLowerCase();
    type Agg={ w:number; l:number; me:Map<string,{w:number;l:number}>; opp:Map<string,{w:number;l:number}>; pair:Map<string, Map<string,{w:number;l:number}>> };
    const map=new Map<string, Agg>();
    for(const r of rows){
      let opp:string|null=null, meC='', opC='', win=false;
      if(r.winningPlayer?.trim?.().toLowerCase()===p){ opp=r.losingPlayer; meC=(r.winningClasses||'').trim(); opC=(r.losingClasses||'').trim(); win=true; }
      else if(r.losingPlayer?.trim?.().toLowerCase()===p){ opp=r.winningPlayer; meC=(r.losingClasses||'').trim(); opC=(r.winningClasses||'').trim(); win=false; }
      else continue;
      const ent=map.get(opp||'(unknown)')||{ w:0,l:0, me:new Map(), opp:new Map(), pair:new Map() };
      win? ent.w++ : ent.l++;
      if(meC){ const s=ent.me.get(meC)||{w:0,l:0}; win? s.w++ : s.l++; ent.me.set(meC,s); }
      if(opC){ const s=ent.opp.get(opC)||{w:0,l:0}; win? s.w++ : s.l++; ent.opp.set(opC,s); }
      if(meC && opC){ const inner=ent.pair.get(meC)||new Map<string,{w:number;l:number}>(); const pr=inner.get(opC)||{w:0,l:0}; win? pr.w++ : pr.l++; inner.set(opC,pr); ent.pair.set(meC,inner); }
      map.set(opp||'(unknown)', ent);
    }
    const out = [...map.entries()].map(([op,e])=>{
      const total=e.w+e.l, winrate= total? e.w/total : 0;
      const classes=[...e.me.entries()].map(([k,s])=>({klass:k,wins:s.w,losses:s.l,total:s.w+s.l,winrate:(s.w+s.l)?s.w/(s.w+s.l):0})).sort((a,b)=>b.total-a.total||b.winrate-a.winrate);
      const oppClasses=[...e.opp.entries()].map(([k,s])=>({klass:k,wins:s.w,losses:s.l,total:s.w+s.l,winrate:(s.w+s.l)?s.w/(s.w+s.l):0})).sort((a,b)=>b.total-a.total||b.winrate-a.winrate);
      const pairs = [...e.pair.entries()].flatMap(([my, inner]) => [...inner.entries()].map(([oppK,s])=>{
        const tot=s.w+s.l; return { my, opp: oppK, wins:s.w, losses:s.l, total:tot, winrate: tot? s.w/tot : 0 };
      })).sort((a,b)=>b.total-a.total||b.winrate-a.winrate);
      let dominantClass:string|undefined; let best=0; for(const c of classes){ if(c.wins>best){best=c.wins; dominantClass=c.klass;} }
      const dominantClassPct = e.w ? best/e.w : 0;
      return { opponent:op, wins:e.w, losses:e.l, total, winrate, dominantClass, dominantClassPct, classes, oppClasses, pairs };
    });
    out.sort((a,b)=>b.total-a.total||b.winrate-a.winrate);
    return out;
  },[rows,player]);

  const [oppQuery,setOppQuery]=useState("");
  const headsUpFiltered=useMemo(()=>{ const q=oppQuery.trim().toLowerCase(); return q? headsUp.filter(h=>h.opponent?.toLowerCase().includes(q)) : headsUp; },[headsUp,oppQuery]);

  async function run(){
    try{
      setErr(null); setLoading(true); setRows([]);
      const e=await earliest(), L=await latest();
      const from = start? await findAtOrAfter(startEpoch(start)!) : e.num;
      const to   = end?   await findAtOrBefore(endEpoch(end)!)   : L.num;
      if(to<from){ setRows([]); setLoading(false); return; }
      const logs=await getLogs(from,to);
      const decoded=(logs as any[]).map(decode).filter(Boolean) as any[];
      decoded.sort((a,b)=>a.blockNumber-b.blockNumber);
      setRows(decoded);
    }catch(ex:any){ setErr(ex?.message||String(ex)); }
    finally{ setLoading(false); }
  }

  const preset=(k:'today'|'last7'|'last30'|'thisMonth'|'prevMonth'|'allTime')=>{
    const now=new Date(); const today=new Date(now.getFullYear(),now.getMonth(),now.getDate());
    const clamp=(s:string)=> s<MIN_DATE?MIN_DATE:s;
    if(k==='today'){ setStart(clamp(fmtDate(today))); setEnd(fmtDate(today)); }
    else if(k==='last7'){ const s=new Date(today); s.setDate(s.getDate()-6); setStart(clamp(fmtDate(s))); setEnd(fmtDate(today)); }
    else if(k==='last30'){ const s=new Date(today); s.setDate(s.getDate()-29); setStart(clamp(fmtDate(s))); setEnd(fmtDate(today)); }
    else if(k==='thisMonth'){ const s=new Date(today.getFullYear(),today.getMonth(),1); setStart(clamp(fmtDate(s))); setEnd(fmtDate(today)); }
    else if(k==='prevMonth'){ const s=new Date(today.getFullYear(),today.getMonth()-1,1); const e2=new Date(today.getFullYear(),today.getMonth(),0); setStart(clamp(fmtDate(s))); setEnd(fmtDate(e2)); }
    else { setStart(MIN_DATE); setEnd(""); }
  };

  const dl=(name:string,data:any)=>{ const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:"application/json"})); const a=document.createElement('a'); a.href=url; a.download=name; a.click(); URL.revokeObjectURL(url); };

  return (
    <div style={{minHeight:'100vh'}}>
      <div className="container">
        <div className="badge">This tool was brought to you by <b style={{margin:'0 4px'}}>megaflop</b><a href="https://x.com/fisiroky" target="_blank" rel="noreferrer" style={{textDecoration:'underline',color:'#fff'}}>Follow on X</a></div>
        <div style={{display:'flex',alignItems:'center',gap:10, marginTop:10}}>
          <img src={SHOWDOWN_LOGO} alt="Showdown logo" style={{height:40,width:40,borderRadius:8}}/>
          <h1 style={{margin:0,fontSize:28,fontWeight:700}}>Showdown Winrate Checker</h1>
        </div>
        <p className="small" style={{marginTop:6}}>Pick a <b>start</b> and <b>end</b> date. We resolve them to blocks and decode on‑chain <code>GameResultEvent</code> logs.</p>

        <img src={SHOWDOWN_BANNER} alt="Showdown banner" className="rounded" style={{width:'100%',marginTop:8}}/>

        <div className="card" style={{marginTop:16}}>
          <div className="grid2">
            <label className="small">Player
              <input className="input" value={player} onChange={e=>setPlayer(e.target.value)} placeholder="megaflop"/>
            </label>
            <div className="grid2">
              <label className="small">Start date
                <input className="input" type="date" value={start} min={MIN_DATE} onChange={e=>setStart(e.target.value<MIN_DATE?MIN_DATE:e.target.value)}/>
              </label>
              <label className="small">End date (empty=latest)
                <input className="input" type="date" value={end} min={MIN_DATE} onChange={e=>setEnd(e.target.value && e.target.value<MIN_DATE?MIN_DATE:e.target.value)}/>
              </label>
            </div>
          </div>
          <div className="small" style={{marginTop:8}}>
            Presets:
            <button className="btn" style={{background:'#fff',color:'#111',border:'1px solid #e5e7eb',marginLeft:8}} onClick={()=>preset('today')}>Today</button>
            <button className="btn" style={{background:'#fff',color:'#111',border:'1px solid #e5e7eb',marginLeft:6}} onClick={()=>preset('last7')}>Last 7</button>
            <button className="btn" style={{background:'#fff',color:'#111',border:'1px solid #e5e7eb',marginLeft:6}} onClick={()=>preset('last30')}>Last 30</button>
            <button className="btn" style={{background:'#fff',color:'#111',border:'1px solid #e5e7eb',marginLeft:6}} onClick={()=>preset('thisMonth')}>This month</button>
            <button className="btn" style={{background:'#fff',color:'#111',border:'1px solid #e5e7eb',marginLeft:6}} onClick={()=>preset('prevMonth')}>Prev month</button>
            <button className="btn" style={{background:'#fff',color:'#111',border:'1px solid #e5e7eb',marginLeft:6}} onClick={()=>preset('allTime')}>All time</button>
          </div>
          <button className="btn" style={{marginTop:12}} onClick={run} disabled={loading}>{loading? "Fetching…" : "Compute Winrate"}</button>
          {err && <div className="card" style={{marginTop:8, borderColor:'#fecaca', background:'#fef2f2', color:'#991b1b'}}>Error: {err}</div>}
        </div>

        <div className="grid3" style={{marginTop:16}}>
          <div className="kpi"><div className="label">Wins</div><div className="value">{stats.wins}</div></div>
          <div className="kpi"><div className="label">Losses</div><div className="value">{stats.losses}</div></div>
          <div className="kpi"><div className="label">Win Rate</div><div className="value">{(stats.winrate*100).toFixed(2)}%</div></div>
        </div>

        <div className="card" style={{marginTop:16}}>
          <b>Per‑Class Performance for {player||'—'}</b>
          <div style={{overflowX:'auto',marginTop:8}}>
            <table>
              <thead><tr><th>Class</th><th>W</th><th>L</th><th>Games</th><th>WR</th></tr></thead>
              <tbody>
                {classStats.length? classStats.map((r,i)=>(<tr key={r.klass+i}><td>{r.klass}</td><td>{r.wins}</td><td>{r.losses}</td><td>{r.total}</td><td>{(r.winrate*100).toFixed(1)}%</td></tr>)) : <tr><td colSpan={5} className="small">No data yet.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>

        <div className="card" style={{marginTop:16}}>
          <b>Class vs Class — (dual classes only)</b>
          <div style={{overflowX:'auto',marginTop:8}}>
            <table>
              <thead><tr><th>Class \\ Class</th>{classVsClass.classes.map(c=> <th key={c}>{c}</th>)}</tr></thead>
              <tbody>
                {classVsClass.matrix.map(row=> (
                  <tr key={row.rowClass}>
                    <td><b>{row.rowClass}</b></td>
                    {row.cells.map(cell=>{
                      const bg = cell.pct===null? 'transparent' : `hsl(${Math.round((cell.pct as number)*120)},85%,60%)`;
                      return <td key={row.rowClass+"->"+cell.colClass} style={{textAlign:'center',background:bg}}>{cell.pct===null? '—' : `${Math.round((cell.pct as number)*100)}% (${cell.total})`}</td>
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="small" style={{marginTop:6}}>Scale: 0% → red, 50% → yellow, 100% → green.</div>
        </div>

        <div className="card" style={{marginTop:16}}>
          <div style={{display:'flex',justifyContent:'space-between',alignItems:'center'}}>
            <b>Heads‑Up vs Opponents for {player||'—'}</b>
            <input className="input" placeholder="Search opponent…" value={oppQuery} onChange={e=>setOppQuery(e.target.value)} />
          </div>

          <div style={{overflowX:'auto', marginTop:8}}>
            <table>
              <thead><tr><th>Opponent</th><th>Games</th><th>W</th><th>L</th><th>WR</th><th>Dominant Class</th></tr></thead>
              <tbody>
                {headsUpFiltered.map(h=>(
                  <tr key={h.opponent}><td>{h.opponent}</td><td>{h.total}</td><td>{h.wins}</td><td>{h.losses}</td><td>{(h.winrate*100).toFixed(1)}%</td><td>{h.dominantClass||'—'}</td></tr>
                ))}
                {!headsUpFiltered.length && <tr><td colSpan={6} className="small">No heads‑up data — fetch first.</td></tr>}
              </tbody>
            </table>
          </div>

          <div style={{marginTop:8}}>
            {headsUpFiltered.map(h => (
              <details key={h.opponent} className="card" style={{marginTop:8}}>
                <summary style={{cursor:'pointer'}}>{h.opponent} — class breakdowns</summary>
                <div className="grid2" style={{marginTop:8}}>
                  <div>
                    <div className="small">Your classes vs {h.opponent}</div>
                    <table>
                      <thead><tr><th>Class</th><th>W</th><th>L</th><th>Games</th><th>WR</th></tr></thead>
                      <tbody>
                        {h.classes.map((c:any,i:number)=>(<tr key={c.klass+i}><td>{c.klass}</td><td>{c.wins}</td><td>{c.losses}</td><td>{c.total}</td><td>{(c.winrate*100).toFixed(1)}%</td></tr>))}
                        {!h.classes.length && <tr><td className="small" colSpan={5}>No class data.</td></tr>}
                      </tbody>
                    </table>
                  </div>
                  <div>
                    <div className="small">Opponent classes</div>
                    <table>
                      <thead><tr><th>Class</th><th>Your W</th><th>Your L</th><th>Games</th><th>Your WR</th></tr></thead>
                      <tbody>
                        {h.oppClasses.map((c:any,i:number)=>(<tr key={c.klass+i}><td>{c.klass}</td><td>{c.wins}</td><td>{c.losses}</td><td>{c.total}</td><td>{(c.winrate*100).toFixed(1)}%</td></tr>))}
                        {!h.oppClasses.length && <tr><td className="small" colSpan={5}>No opponent class data.</td></tr>}
                      </tbody>
                    </table>
                  </div>
                  <div style={{gridColumn:'1 / -1'}}>
                    <div className="small">Head‑to‑Head class pairs (you vs {h.opponent})</div>
                    <table>
                      <thead><tr><th>Your class</th><th>Opponent class</th><th>W</th><th>L</th><th>Games</th><th>WR</th></tr></thead>
                      <tbody>
                        {h.pairs?.map((p:any,i:number)=>(<tr key={p.my+'|'+p.opp+'|'+i}><td>{p.my}</td><td>{p.opp}</td><td>{p.wins}</td><td>{p.losses}</td><td>{p.total}</td><td>{(p.winrate*100).toFixed(1)}%</td></tr>))}
                        {(!h.pairs || h.pairs.length===0) && <tr><td className="small" colSpan={6}>No paired class data.</td></tr>}
                      </tbody>
                    </table>
                  </div>
                </div>
              </details>
            ))}
          </div>
        </div>

        <div className="card" style={{marginTop:16}}>
          <div style={{display:'flex',justifyContent:'space-between',alignItems:'center'}}>
            <b>Matches for {player||'—'} ({filtered.length})</b>
            {filtered.length>0 && <button className="btn" style={{background:'#fff',color:'#111',border:'1px solid #e5e7eb'}} onClick={()=>dl(`showdown_matches_for_${player||'player'}.json`, filtered)}>Download JSON</button>}
          </div>
          <div style={{overflowX:'auto',marginTop:8}}>
            <table>
              <thead><tr><th>Block</th><th>#</th><th>Res</th><th>Opponent</th><th>Started</th><th>Reason</th><th>Tx</th></tr></thead>
              <tbody>
                {filtered.map((r,i)=>(<tr key={r.txHash+i}><td>{r.blockNumber}</td><td>{r.gameNumber}</td><td><b>{r.result}</b></td><td>{r.opponent}</td><td>{r.startedAt}</td><td>{r.endReason}</td><td><a href={`https://web3.okx.com/explorer/megaeth-testnet/tx/${r.txHash}`} target="_blank" rel="noreferrer">tx</a></td></tr>))}
                {!filtered.length && <tr><td className="small" colSpan={7}>No matches in range.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>

        <div className="card" style={{margin:'16px 0 24px'}}>
          <div style={{display:'flex',justifyContent:'space-between',alignItems:'center'}}>
            <b>All Decoded Matches ({rows.length})</b>
            {rows.length>0 && <button className="btn" style={{background:'#fff',color:'#111',border:'1px solid #e5e7eb'}} onClick={()=>dl("showdown_winrate_results.json", rows)}>Download JSON</button>}
          </div>
          <div style={{overflowX:'auto',marginTop:8}}>
            <table>
              <thead><tr><th>Block</th><th>#</th><th>Game ID</th><th>Started</th><th>Winner</th><th>Loser</th><th>Reason</th><th>Tx</th></tr></thead>
              <tbody>
                {rows.slice().sort((a,b)=>b.blockNumber-a.blockNumber).map((r,i)=>(<tr key={r.txHash+i}><td>{r.blockNumber}</td><td>{r.gameNumber}</td><td>{r.gameId}</td><td>{r.startedAt}</td><td><b>{r.winningPlayer}</b></td><td>{r.losingPlayer}</td><td>{r.endReason}</td><td><a href={`https://web3.okx.com/explorer/megaeth-testnet/tx/${r.txHash}`} target="_blank" rel="noreferrer">tx</a></td></tr>))}
                {!rows.length && <tr><td className="small" colSpan={8}>No rows yet. Pick a date range and click Compute.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>

      </div>
    </div>
  );
}

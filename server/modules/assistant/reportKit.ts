import "server-only";

const PALETTE = {
    light: { bg: "#ffffff", fg: "#0a0a0a", muted: "#f5f5f5", mutedFg: "#525252", border: "#e5e5e5", primary: "#2b7fff", ok: "#0d7a3e", warn: "#a15c00", bad: "#c4262e", okBg: "#e7f6ee", warnBg: "#fdf1dc", badBg: "#fdeaea" },
    dark: { bg: "#0a0a0a", fg: "#fafafa", muted: "#1c1c1c", mutedFg: "#a3a3a3", border: "#2a2a2a", primary: "#5b9bff", ok: "#4ade80", warn: "#fbbf24", bad: "#f87171", okBg: "#12301f", warnBg: "#33260a", badBg: "#3a1717" },
} as const;

export const CHART_COLORS = ["#2b7fff", "#14b8a6", "#f59e0b", "#8b5cf6", "#f43f5e", "#38bdf8", "#84cc16"];

export const KIT_CSS = (theme: "light" | "dark"): string => {
    const c = PALETTE[theme];
    return `
:root{color-scheme:${theme};--bg:${c.bg};--fg:${c.fg};--muted:${c.muted};--muted-fg:${c.mutedFg};--border:${c.border};--primary:${c.primary}}
*{box-sizing:border-box}
html,body{margin:0;background:var(--bg);color:var(--fg);font:14px/1.5 ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
h1,h2,h3{margin:0;letter-spacing:-.01em;font-weight:600}h1{font-size:20px}h2{font-size:16px}h3{font-size:14px}p{margin:0}
.hub-page{max-width:1100px;margin:0 auto;padding:20px;display:flex;flex-direction:column;gap:16px}
.hub-grid{display:grid;gap:12px;grid-template-columns:repeat(auto-fit,minmax(220px,1fr))}
.hub-card{border:1px solid var(--border);border-radius:14px;padding:16px;background:var(--bg);display:flex;flex-direction:column;gap:10px;min-width:0}
.hub-kpi{display:flex;flex-direction:column;gap:4px;min-width:0}
.hub-label{font-size:12px;color:var(--muted-fg)}.hub-value{font-size:24px;font-weight:600;letter-spacing:-.02em;font-variant-numeric:tabular-nums}.hub-hint{font-size:12px;color:var(--muted-fg)}
.hub-muted{color:var(--muted-fg)}
.hub-badge{display:inline-flex;align-items:center;border-radius:999px;padding:1px 8px;font-size:12px;font-weight:500;background:var(--muted);color:var(--fg)}
.hub-ok{background:${c.okBg};color:${c.ok}}.hub-warn{background:${c.warnBg};color:${c.warn}}.hub-bad{background:${c.badBg};color:${c.bad}}
.hub-chart{position:relative;height:280px;width:100%}
.hub-bar{height:8px;border-radius:999px;background:var(--muted);overflow:hidden}.hub-bar>i{display:block;height:100%;background:var(--primary);border-radius:999px}
table{width:100%;border-collapse:collapse;font-size:13px}th{text-align:start;font-weight:500;color:var(--muted-fg);font-size:12px}
th,td{padding:8px 10px;border-bottom:1px solid var(--border);vertical-align:top}td.num,th.num{text-align:end;font-variant-numeric:tabular-nums}
.hub-scroll{overflow-x:auto}
`;
};

export const KIT_JS = `
(function(){
  var B=window.HUB_BOOT||{data:{},columns:{},errors:{},theme:"light",locale:"ru"};
  var colors=${JSON.stringify(CHART_COLORS)};
  var nf=new Intl.NumberFormat("ru-RU",{maximumFractionDigits:0});
  var nf1=new Intl.NumberFormat("ru-RU",{maximumFractionDigits:1});
  var pf=new Intl.NumberFormat("ru-RU",{style:"percent",maximumFractionDigits:1});
  function isNum(v){return typeof v==="number"&&isFinite(v)}
  var fmt={
    int:function(v){return isNum(v)?nf.format(v):"\\u2014"},
    num:function(v){return isNum(v)?nf1.format(v):"\\u2014"},
    pct:function(v){return isNum(v)?pf.format(v):"\\u2014"},
    date:function(v){var m=/^(\\d{4})-(\\d{2})-(\\d{2})/.exec(String(v||""));return m?m[3]+"."+m[2]+"."+m[1]:String(v==null?"":v)}
  };
  function sum(rows,key){return (rows||[]).reduce(function(s,r){return s+(isNum(r[key])?r[key]:0)},0)}
  function chart(el,cfg){
    if(!window.Chart)throw new Error("Chart.js is not loaded: use the word Chart in your script");
    var dark=B.theme==="dark",fg=dark?"#a3a3a3":"#525252",grid=dark?"#2a2a2a":"#e5e5e5";
    var C=window.Chart;C.defaults.color=fg;C.defaults.borderColor=grid;C.defaults.font.family='ui-sans-serif,system-ui,sans-serif';C.defaults.font.size=12;
    cfg=cfg||{};cfg.options=Object.assign({responsive:true,maintainAspectRatio:false,animation:false},cfg.options||{});
    var multi=cfg.type==="pie"||cfg.type==="doughnut";
    ((cfg.data&&cfg.data.datasets)||[]).forEach(function(d,i){
      if(d.backgroundColor===undefined)d.backgroundColor=multi?colors:colors[i%colors.length];
      if(d.borderColor===undefined&&!multi&&(cfg.type==="line"))d.borderColor=colors[i%colors.length];
      if(multi&&d.borderWidth===undefined)d.borderWidth=0;
    });
    return new C(el.getContext?el:el.querySelector("canvas"),cfg);
  }
  window.HUB={data:B.data,columns:B.columns,errors:B.errors,theme:B.theme,locale:B.locale,colors:colors,fmt:fmt,sum:sum,chart:chart};
})();
`;

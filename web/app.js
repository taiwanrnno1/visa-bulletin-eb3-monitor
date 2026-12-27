"use strict";
const $ = id => document.getElementById(id);
const POLL = 10 * 60 * 1000;
const WORKER = "https://visa-bulletin-eb3-push.t6213982-32d.workers.dev";
const SITE = "https://taiwanrnno1.github.io/visa-bulletin-eb3-monitor/";
const PD = "visaBulletinEb3PriorityDate";
const RECEIPT = "heimiCaseReceiptNumber";
const FIELD = "eb3_all_chargeability_final_action_date";
const state = { current: null, rows: [], range: 12, live: false, loading: false };
const monthMap = Object.fromEntries("JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC".split(" ").map((m,i) => [m,i]));

function parseVisaDate(value) {
  const text = String(value || "").trim().toUpperCase();
  const bulletin = text.match(/^(\d{2})([A-Z]{3})(\d{2})$/);
  if (bulletin) {
    const year = Number(bulletin[3]);
    const fullYear = year < 70 ? 2000 + year : 1900 + year;
    const month = monthMap[bulletin[2]];
    if (month === undefined) return null;
    return validUtcDate(fullYear, month, Number(bulletin[1]));
  }

  const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (iso) {
    return validUtcDate(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
  }

  return null;
}

function validUtcDate(year, month, day) {
  const date = new Date(Date.UTC(year, month, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month && date.getUTCDate() === day
    ? date : null;
}

function toIsoDate(date) {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function normalizeReceiptNumber(value) {
  return String(value || "").replace(/[\s-]/g, "").toUpperCase();
}

function isValidReceiptNumber(value) {
  return /^[A-Z]{3}\d{10}$/.test(normalizeReceiptNumber(value));
}

function daysBetween(firstDate, secondDate) {
  return Math.round((secondDate - firstDate) / 86400000);
}

function getTodayUtc() {
  const today = new Date();
  return new Date(Date.UTC(today.getFullYear(), today.getMonth(), today.getDate()));
}

async function copyText(text) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }

  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.className = "clipboard";
  document.body.append(textarea);
  textarea.select();
  try {
    if (!document.execCommand("copy")) throw new Error("copy failed");
  } finally { textarea.remove(); }
}

function issue(item, short = false) {
  return short ? `${item.year}/${String(item.month).padStart(2,"0")}` : `${item.year} 年 ${item.month} 月`;
}

function publication(item) {
  const day = parseVisaDate(item?.published_on);
  return day ? `（${day.getUTCFullYear()} 年 ${day.getUTCMonth()+1} 月 ${day.getUTCDate()} 日公告）` : "（公告日待確認）";
}

function valueLabel(value) {
  const date = parseVisaDate(value);
  if (date) return toIsoDate(date).replaceAll("-", ".");
  return { C:"無日期限制", U:"無可用名額" }[value] || "—";
}

function movement(old, value) {
  if (!old) return "無上期資料";
  if (old === value) return "維持不變";
  const a = parseVisaDate(old), b = parseVisaDate(value);
  if (!a || !b) return `${old} → ${value}`;
  const days = daysBetween(a,b);
  return `${days > 0 ? "前進" : "倒退"} ${Math.abs(days)} 天`;
}

function official(url) {
  return typeof url === "string" && /^https:\/\/travel\.state\.gov\/content\/travel\/en\/legal\/visa-law0\/visa-bulletin\/\d{4}\/visa-bulletin-for-[a-z]+-\d{4}\.html$/i.test(url);
}

function validRow(item) {
  return item && Number.isInteger(item.year) && Number.isInteger(item.month) && item.month >= 1 && item.month <= 12 &&
    official(item.source_url) && (parseVisaDate(item[FIELD]) || ["C","U"].includes(item[FIELD]));
}

function validSnapshot(data) {
  return data?.official_verified === true && validRow(data) && Number.isFinite(Date.parse(data.checked_at)) &&
    Array.isArray(data.history) && data.history.length >= 2 && data.history.every(validRow) &&
    data.history.at(-1)?.source_url === data.source_url && data.history.at(-1)[FIELD] === data[FIELD] &&
    data.history.at(-2)?.source_url === data.previous_bulletin_source_url &&
    data.history.at(-2)?.[FIELD] === data.previous_bulletin_eb3_all_chargeability_final_action_date;
}

function encouragementFor(movement) {
  const kind = movement?.kind || "same";
  if (kind === "advanced") {
    return {
      tone: "advanced",
      kicker: "🚀 排期前進",
      title: "恭喜！又往前一步喵～",
      text: "恭喜又往前一步，離目標越來越近了。黑咪陪你一起加油！",
    };
  }
  if (kind === "retrogressed") {
    return {
      tone: "retrogressed",
      kicker: "⬅️ 排期倒退",
      title: "先深呼吸，我們還在隊伍裡喵",
      text: "排期倒退真的很讓人沮喪，至少我們還在隊伍裡。黑咪陪你再撐一下，等下個好消息。",
    };
  }
  return {
    tone: "same",
    kicker: "⏸️ 排期不變",
    title: "排期維持住了！",
    text: "沒有前進也沒有倒退，黑咪先按住希望，陪你等下個月喵～",
  };
}

function launchFireworks() {
  if (!window.matchMedia || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  if (document.body.dataset.paused === "yes") return;
  const fireworks = $("fireworks");
  fireworks.replaceChildren();
  fireworks.classList.add("active");
  const colors = ["#ffcf33", "#ff6b6b", "#38bdf8", "#22c55e", "#a855f7"];

  for (let i = 0; i < 34; i += 1) {
    const spark = document.createElement("span");
    spark.style.left = `${15 + Math.random() * 70}%`;
    spark.style.top = `${12 + Math.random() * 34}%`;
    spark.style.setProperty("--x", `${(Math.random() - 0.5) * 280}px`);
    spark.style.setProperty("--y", `${80 + Math.random() * 220}px`);
    spark.style.background = colors[i % colors.length];
    spark.style.animationDelay = `${Math.random() * 0.35}s`;
    fireworks.appendChild(spark);
  }

  window.setTimeout(() => {
    fireworks.classList.remove("active");
    fireworks.replaceChildren();
  }, 2600);
}

function render(snapshot, live, backup) {
  // The hourly backup owns publication metadata. Match each issue by official URL.
  const dates = new Map((backup?.history || []).map(row => [row.source_url, row.published_on]));
  const rows = snapshot.history.map(row => ({
    ...row, published_on: dates.get(row.source_url) || row.published_on ||
      state.rows.find(old => old.source_url === row.source_url)?.published_on
  }));
  const current = rows.at(-1), prior = rows.at(-2);
  const checked = new Date(snapshot.checked_at);
  if (state.current && (state.checked > checked ||
      state.current.year * 12 + state.current.month > current.year * 12 + current.month)) return;
  const changed = current.source_url !== state.current?.source_url || current[FIELD] !== state.current?.[FIELD];
  state.checked = checked;
  state.live = live && Date.now() - checked <= 3 * POLL && checked - Date.now() < 60000;
  state.current = current;
  state.rows = rows;
  $("bulletinValue").textContent = issue(current) + "排期";
  $("releaseDate").textContent = publication(current);
  $("dateValue").textContent = valueLabel(current[FIELD]);
  $("rawDate").textContent = current[FIELD];
  $("rawDate").href = $("sourceLink").href = current.source_url;
  const change = movement(prior[FIELD], current[FIELD]);
  const kind = snapshot.movement_from_previous_bulletin?.kind;
  document.body.dataset.kind = kind || "";
  $("movementValue").textContent = ({ advanced:"↗ ",retrogressed:"↘ " }[kind] || "") + change;
  const mood = encouragementFor(snapshot.movement_from_previous_bulletin);
  const known = ["advanced","same","retrogressed"].includes(kind);
  document.body.dataset.mood = known ? mood.tone : "";
  $("messageKicker").textContent = known ? mood.kicker : "排期狀態";
  $("encouragementTitle").textContent = known ? mood.title : change;
  $("encouragement").textContent = known ? mood.text : "請查閱國務院原文，確認本期名額狀態。";
  if (kind === "advanced" && changed && state.live) launchFireworks();
  const priorLink = $("previousSourceLink");
  priorLink.hidden = false;
  priorLink.href = prior.source_url;
  const sub = document.createElement("span");
  sub.textContent = publication(prior);
  priorLink.replaceChildren(`上期 · ${issue(prior)}　${prior[FIELD]}`, sub);
  $("checkedAt").textContent = "上次核對 " + checked.toLocaleString("zh-TW", {
    year:"numeric", month:"2-digit", day:"2-digit", hour:"2-digit", minute:"2-digit",
    hour12:false, timeZoneName:"short"
  });
  showFreshness();
  renderPd();
  renderHistory();
}

function showFreshness() {
  if (!state.current) return;
  if (Date.now() - state.checked > 3 * POLL) state.live = false;
  const current = state.current, prior = state.rows.at(-2);
  $("connectionStatus").textContent = state.live ? "已核對國務院資料" : "備存資料";
  $("connectionStatus").dataset.live = String(state.live);
  $("noticeText").hidden = state.live;
  $("noticeText").textContent = state.live ? "" : "暫時無法確認最新排期，目前比對使用上次核對的資料。請查閱國務院原文。";
  $("sharePreview").textContent = [
    state.theme?.shareTitle ?? "🐈‍⬛ 黑咪快報｜排期更新",
    ...(state.live ? [] : ["⚠️ 備存資料，請核對原文"]),
    `🇹🇼 台灣 EB-3 ｜ ${issue(current)}排期${publication(current)}`,
    "",
    `📅 表 A 截止日　${valueLabel(current[FIELD])}（${current[FIELD]}）`,
    `📊 與上期相比　${movement(prior[FIELD],current[FIELD])}`,
    `🗓️ 上期　${issue(prior)} · ${prior[FIELD]}${publication(prior)}`,
    "",
    ...(state.theme?.wish ? [state.theme.wish] : []),
    "✈️ 黑咪快報　" + SITE
  ].join("\n");
  $("copyShareCard").disabled = false;
  $("makeCard").disabled = false;
}

async function getJSON(url) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    const response = await fetch(url, {cache:"no-store", signal:controller.signal, credentials:"omit"});
    if (!response.ok) throw Error("無法取得資料");
    return await response.json();
  } finally { clearTimeout(timeout); }
}

async function latestBackup() {
  // Commits by the scheduled GITHUB_TOKEN do not rebuild GitHub Pages.
  const url = "https://raw.githubusercontent.com/taiwanrnno1/visa-bulletin-eb3-monitor/main/visa_bulletin_state.json";
  try {
    const snapshot = await getJSON(url);
    if (validSnapshot(snapshot)) return snapshot;
  } catch { /* The Pages copy remains available if the raw host is blocked. */ }
  return getJSON("../visa_bulletin_state.json");
}

async function refresh() {
  if (state.loading) return;
  state.loading = $("checkNow").disabled = true;
  let backup = null, cloud = null;
  try {
    await Promise.all([
      latestBackup().then(data => {
        if (!validSnapshot(data)) return;
        backup = data;
        if (cloud) render(cloud.state, !cloud.stale, backup);
        else if (!state.current) render(backup,false,backup);
      }).catch(() => {}),
      getJSON(WORKER + "/api/status").then(data => {
        if (!data.ok || !validSnapshot(data.state)) return;
        cloud = data;
        render(cloud.state,!cloud.stale,backup);
      }).catch(() => {})
    ]);
    if (backup && (!state.current || Date.parse(backup.checked_at) > +state.checked)) render(backup,false,backup);
    if (!cloud || Date.parse(cloud.state.checked_at) < +state.checked) state.live = false;
    if (!state.current) {
      $("connectionStatus").textContent = "無法取得資料";
      $("bulletinValue").textContent = "排期暫時無法載入";
      $("movementValue").textContent = "請查閱國務院原文";
      $("encouragementTitle").textContent = "暫時無法核對排期";
      $("encouragement").textContent = "請稍後再試，或點上方國務院官方公告。";
      $("sharePreview").textContent = "目前無法產生分享文。";
    } else showFreshness();
  } finally { state.loading = $("checkNow").disabled = false; }
}

function read(key) {
  try { return localStorage.getItem(key) || ""; } catch { return ""; }
}

let feedbackTimer;
function feedback(text) {
  clearTimeout(feedbackTimer);
  $("feedback").textContent = text;
  $("feedback").hidden = false;
  feedbackTimer = setTimeout(() => { $("feedback").hidden = true; }, 4200);
}

function save(key, value) {
  try {
    if (value) localStorage.setItem(key,value);
    else localStorage.removeItem(key);
    feedback(value ? "已儲存在這台裝置" : "已清除這台裝置上的資料");
    return true;
  } catch {
    feedback("瀏覽器限制網站儲存，未能變更本機資料。");
    return false;
  }
}

function renderPd() {
  const input = $("pdInput").value.trim();
  const pd = parseVisaDate(input);
  const result = $("progressBadge");
  const today = getTodayUtc();
  const current = state.current;
  const cutoff = parseVisaDate(current?.[FIELD]);
  $("waitedDays").textContent = "PD 距今：" + (pd && pd <= today ? daysBetween(pd,today)+" 天" : "--");
  $("gapDays").textContent = "與截止日相差：" + (pd && pd <= today && cutoff ? Math.abs(daysBetween(pd,cutoff))+" 天" : "--");
  $("clearPd").hidden = !input && !read(PD);
  $("pdDatePicker").value = pd ? toIsoDate(pd) : "";
  const valid = pd && pd <= today && cutoff;
  const earlier = valid && pd < cutoff;
  document.body.dataset.ready = earlier ? "yes" : "no";
  $("distance").hidden = !valid;
  if (valid) {
    $("from").textContent = (earlier ? "我的 PD · " : "表 A 截止日 · ") + toIsoDate(earlier ? pd : cutoff);
    $("to").textContent = (earlier ? "表 A 截止日 · " : "我的 PD · ") + toIsoDate(earlier ? cutoff : pd);
  } else {
    $("from").textContent = $("to").textContent = "";
  }
  function display(title, text, tone="") {
    result.parentElement.dataset.tone = tone;
    result.textContent = title;
    $("progressText").textContent = text;
  }
  if (!input) return display("輸入 PD 即可比對截止日", "只有按下儲存，才會記在這台裝置。");
  if (!pd) return display("請輸入有效日期", "例如 2024-08-01 或 01AUG24。","error");
  if (pd > today) return display("日期晚於今天","請確認你的 Priority Date。","error");
  if (!current) return display("尚無排期資料","取得表 A 後會自動比對。");
  const info = `${issue(current)}表 A · PD 距今 ${daysBetween(pd,today)} 天`;
  if (!cutoff) return display(valueLabel(current[FIELD]),info);
  const gap = daysBetween(pd,cutoff);
  if (gap === 0) return display("PD 與截止日相同","須早於該期截止日，同一天仍未符合日期條件。");
  display(`PD ${gap>0?"早於":"晚於"}截止日 ${Math.abs(gap)} 天`,info,gap>0?"ready":"");
}

function renderHistory() {
  const rows = state.rows.slice(-state.range);
  const slider = $("historySlider");
  const series = rows.map(row => parseVisaDate(row[FIELD]));
  const numbers = series.filter(Boolean).map(Number);
  const min = Math.min(...numbers), max = Math.max(...numbers);
  const chart = $("historyChart");
  const width = chart.clientWidth || 340, height = chart.clientHeight || 110;
  const x = i => rows.length === 1 ? width/2 : 8 + (width-16)*i/(rows.length-1);
  const y = i => max === min ? height/2 : 10+(height-20)*(max-series[i])/(max-min);
  function draw(tag,attrs) {
    const node = document.createElementNS("http://www.w3.org/2000/svg",tag);
    for (const [name,value] of Object.entries(attrs)) node.setAttribute(name,value);
    chart.append(node);
    return node;
  }
  chart.replaceChildren();
  chart.setAttribute("viewBox",`0 0 ${width} ${height}`);
  const counts = [0,0,0];
  for (let i=0;i<4;i++) draw("path",{d:`M8 ${10+(height-20)*i/3}H${width-8}`,stroke:"#dce6f1","stroke-dasharray":"4 4"});
  series.forEach((date,i) => {
    if (!date) return;
    const connected = series[i-1] && rows[i].year*12+rows[i].month === rows[i-1].year*12+rows[i-1].month+1;
    const delta = connected ? Math.sign(date-series[i-1]) : 0;
    const color = ["#c34c51",state.theme?.flatLine ?? "#447ebf","#098264"][delta+1];
    if (connected) {
      counts[delta+1]++;
      draw("path",{d:`M${x(i-1)} ${y(i-1)}L${x(i)} ${y(i)}V${height}H${x(i-1)}Z`,fill:state.theme?.chartFill ?? "#e4f1ff",opacity:0.7});
      draw("line",{class:"leg",pathLength:1,x1:x(i-1),y1:y(i-1),x2:x(i),y2:y(i),stroke:color,"stroke-width":2.6});
    }
    draw("circle",{cx:x(i),cy:y(i),r:3.7,fill:color,stroke:"white","stroke-width":1.2});
  });
  const cursor = draw("line",{y1:1,y2:height,stroke:"#174c97","stroke-dasharray":"4 3"});
  const marker = draw("path",{
    d:"M-4 4 Q-6 2 -3 -1 Q0 -5 3 -1 Q6 2 4 4 Q2 5 0 4 Q-2 5 -4 4 M-6 -3a1.5 2 0 1 0 .1 0 M-2 -7a1.65 2 0 1 0 .1 0 M2 -7a1.65 2 0 1 0 .1 0 M6 -3a1.5 2 0 1 0 .1 0",
    fill:"#15588b",stroke:"white","stroke-width":1.8,"paint-order":"stroke"
  });
  slider.max = rows.length-1;
  const savedIndex = rows.findIndex(row => row.source_url === state.selected);
  slider.value = savedIndex < 0 ? slider.max : savedIndex;
  slider.oninput = () => {
    const i = Number(slider.value), row = rows[i];
    state.selected = i === rows.length-1 ? null : row.source_url;
    $("historyPoint").textContent = `${issue(row,true)} · ${row[FIELD]} ↗`;
    $("historyPoint").href = row.source_url;
    const prior = state.rows[state.rows.indexOf(row)-1];
    $("pointMove").textContent = movement(prior?.[FIELD],row[FIELD]);
    slider.setAttribute("aria-valuetext",issue(row)+"，"+valueLabel(row[FIELD])+"，"+$("pointMove").textContent);
    cursor.setAttribute("x1",x(i)); cursor.setAttribute("x2",x(i));
    marker.setAttribute("transform", "translate(" + x(i) + "," + (series[i] ? y(i) : -30) + ")");
  };
  slider.oninput();
  $("chartStart").textContent = issue(rows[0],true);
  $("chartEnd").textContent = issue(rows.at(-1),true);
  $("historyInsight").textContent = `前進 ${counts[2]} 次　持平 ${counts[1]} 次　倒退 ${counts[0]} 次`+
    (numbers.length<rows.length?"（C、U 不計入）":"");
  const table = $("historyRows");
  table.replaceChildren();
  for (const row of [...rows].reverse()) {
    const tr = table.insertRow();
    const link = document.createElement("a");
    link.href = row.source_url;
    link.target = "_blank"; link.rel = "noreferrer";
    link.textContent = issue(row,true);
    tr.insertCell().append(link);
    tr.insertCell().textContent = parseVisaDate(row.published_on) ? row.published_on : "待確認";
    tr.insertCell().textContent = row[FIELD];
  }
}

// Seasonal artwork uses the existing classic layout. Include the year and Taiwan offset.
// Only add approved, non-overlapping windows here. End is exclusive.
const seasons = [
  {
    start: Date.parse("2026-12-20T00:00:00+08:00"),
    end: Date.parse("2026-12-27T00:00:00+08:00"),
    flight: "../assets/christmas.webp",
    flatLine: "#527e75",
    chartFill: "#d8eee5",
    shareTitle: "🎄 黑咪快報｜Merry Christmas! 🐈‍⬛",
    wish: "🎁 等排期的你辛苦了，願下一份好消息就輪到你！🐾"
  }
];

// The original image in the HTML is authoritative, even when a seasonal image fails.
const classicFlight = $("flight").getAttribute("src");
const classicFlightSet = $("flight").getAttribute("srcset") || "";
let seasonTimer;
function seasonalTheme(now = new Date()) {
  const time = now.getTime();
  const theme = seasons.find(s => s.start <= time && time < s.end) ?? null;
  if (state.theme === theme) return;
  state.theme = theme;
  const flight = $("flight");
  flight.onerror = theme?.flight ? () => {
    flight.onerror = null;
    flight.srcset = classicFlightSet;
    flight.src = classicFlight;
  } : null;
  flight.srcset = theme?.flight ? "" : classicFlightSet;
  const src = theme?.flight ?? classicFlight;
  if (flight.getAttribute("src") !== src) flight.src = src;
  if (state.current) { renderHistory(); showFreshness(); }
}

function syncSeason() {
  clearTimeout(seasonTimer);
  const now = new Date();
  seasonalTheme(now);
  const next = Math.min(...seasons.flatMap(s => [s.start,s.end]).filter(t => t > now.getTime()));
  // Bound long waits to stay within browser timer limits. No timer after the last event.
  if (Number.isFinite(next)) {
    seasonTimer = setTimeout(syncSeason, Math.min(86400000, Math.max(0, next - Date.now())));
  }
}

async function subscription() {
  if (!("serviceWorker" in navigator && "PushManager" in window)) return null;
  const registration = await navigator.serviceWorker.getRegistration("../");
  return registration?.pushManager.getSubscription();
}

function updateButton(sub) {
  $("enableNotifications").querySelector("span").textContent = sub ? "取消通知" : "開啟通知";
}

async function toggleNotifications() {
  if (!("Notification" in window && "PushManager" in window && "serviceWorker" in navigator)) {
    $("guideModal").showModal();
    return;
  }
  const button = $("enableNotifications");
  button.disabled = true;
  try {
    if (!button.textContent.includes("取消") && Notification.permission !== "granted" && await Notification.requestPermission() !== "granted") {
      feedback("通知未開啟。可在瀏覽器的網站權限中調整。");
      return;
    }
    const existing = await subscription();
    if (button.textContent.includes("取消")) {
      if (!existing) {
        updateButton(null);
        feedback("這台裝置目前沒有訂閱。");
        return;
      }
      if (!await existing.unsubscribe()) throw Error();
      updateButton(null);
      feedback("已取消這台裝置的通知");
      return;
    }
    await navigator.serviceWorker.register("../service-worker.js");
    const registration = await navigator.serviceWorker.ready;
    const key = await getJSON(WORKER+"/api/vapid-public-key");
    if (!key.ok || !key.publicKey) throw Error();
    const sub = existing || await registration.pushManager.subscribe({
      userVisibleOnly:true,
      applicationServerKey:Uint8Array.from(atob(key.publicKey.replace(/-/g,"+").replace(/_/g,"/")), c=>c.charCodeAt(0))
    });
    try {
      const reply = await fetch(WORKER+"/api/subscribe",{
        method:"POST", headers:{"Content-Type":"application/json"},
        body:JSON.stringify({subscription:sub.toJSON()})
      });
      if (!reply.ok || !(await reply.json()).ok) throw Error();
    } catch (error) {
      if (!existing) await sub.unsubscribe().catch(() => {});
      throw error;
    }
    updateButton(sub);
    feedback("已開啟排期通知");
  } catch {
    feedback("通知設定未完成，請檢查網路與通知權限後再試。");
  } finally { button.disabled = false; }
}

function start() {
  syncSeason();
  window.addEventListener("pageshow", syncSeason);
  $("openGuide").onclick = () => $("guideModal").showModal();
  $("checkNow").onclick = refresh;
  $("enableNotifications").onclick = toggleNotifications;
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("../service-worker.js").catch(() => {});
  }
  subscription().then(updateButton).catch(() => {});
  $("shareSite").onclick = async () => {
    try {
      if (navigator.share) return await navigator.share({title:document.title,url:SITE});
      await copyText(SITE);
      feedback("已複製網站連結");
    } catch (error) { if (error.name !== "AbortError") feedback("請從瀏覽器複製網址。"); }
  };
  $("copyShareCard").onclick = async () => {
    syncSeason();
    showFreshness();
    try { await copyText($("sharePreview").textContent); feedback("已複製排期分享文"); }
    catch { feedback("請手動選取分享文後複製。"); }
  };
  $("pdInput").value = read(PD);
  $("pdInput").oninput = renderPd;
  $("pdDatePicker").max = toIsoDate(getTodayUtc());
  $("pdDatePicker").onchange = () => {
    $("pdInput").value = $("pdDatePicker").value;
    renderPd();
  };
  $("pdForm").onsubmit = e => {
    e.preventDefault();
    const pd = parseVisaDate($("pdInput").value);
    if (!pd || pd > getTodayUtc()) {
      $("pdInput").focus();
      feedback("請先輸入有效的優先日。");
      return;
    }
    if (!save(PD,toIsoDate(pd))) return;
    renderPd();
    $("pdModalText").textContent = (state.current && !state.live ? "備存資料｜" : "") +
      $("progressBadge").textContent + "。" + $("progressText").textContent;
    $("pdModal").showModal?.();
  };
  $("clearPd").onclick = () => {
    if (save(PD,"")) {
      $("pdInput").value = "";
      renderPd();
    }
  };
  renderPd();
  const receipt = $("receiptInput");
  // Keep the original one-time privacy migration, never discard a later opt-in save.
  const reset = "heimiCaseReceiptPrivacyResetV1";
  if (!read(reset)) {
    try {
      localStorage.removeItem(RECEIPT);
      localStorage.setItem(reset,"done");
    } catch { /* Storage may be unavailable. */ }
  }
  receipt.value = read(reset) ? read(RECEIPT) : "";
  const note = $("caseNote").textContent;
  receipt.oninput = () => {
    $("clearReceipt").hidden = !receipt.value && !read(RECEIPT);
    $("caseNote").textContent = note;
  };
  receipt.oninput();
  $("clearReceipt").onclick = () => {
    if (save(RECEIPT,"")) {
      receipt.value = "";
      receipt.oninput();
    }
  };
  function checkedReceipt() {
    const value = normalizeReceiptNumber(receipt.value);
    if (isValidReceiptNumber(value)) return value;
    $("caseNote").textContent = "請輸入 3 個英文字母和 10 位數字。";
    receipt.focus();
    return "";
  }
  $("caseForm").onsubmit = e => {
    e.preventDefault();
    const value = checkedReceipt();
    if (value && save(RECEIPT,value)) receipt.value = value;
  };
  $("copyReceipt").onclick = async () => {
    const value = checkedReceipt();
    if (!value) return;
    try { await copyText(value); feedback("已複製號碼，請到 USCIS 貼上。"); }
    catch { receipt.select(); feedback("請手動複製已選取的號碼。"); }
  };
  const ranges = document.querySelectorAll("[data-range]");
  for (const btn of ranges) btn.onclick = () => {
    state.range = Number(btn.dataset.range);
    for (const other of ranges) other.setAttribute("aria-pressed",String(other === btn));
    if (state.current) renderHistory();
  };
  if ("ResizeObserver" in window) {
    new ResizeObserver(() => { if (state.current) renderHistory(); }).observe($("historyChart"));
  }
  refresh();
  window.setInterval(() => { syncSeason(); showFreshness(); refresh(); }, POLL);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) return;
    syncSeason();
    showFreshness();
    if (!state.live || Date.now()-state.checked >= POLL) refresh();
  });
}
start();

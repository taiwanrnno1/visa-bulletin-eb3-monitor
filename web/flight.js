"use strict";

// Presentation controls are independent from the bulletin, notifications and saved inputs.
(() => {
  const body = document.body;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  function toggle(button, name, icons) {
    const enabled = body.classList.toggle(name);
    button.setAttribute("aria-pressed", String(enabled));
    button.textContent = icons[Number(enabled)];
    return enabled;
  }
  $("night").onclick = () => toggle($("night"), "night", ["☾", "☀"]);
  $("pause").onclick = () => {
    const paused = toggle($("pause"), "paused", ["Ⅱ", "▷"]);
    body.dataset.paused = paused ? "yes" : "no";
    $("pause").title = paused ? "繼續動畫" : "暫停動畫";
    $("pause").setAttribute("aria-label", $("pause").title);
  };
  document.addEventListener("visibilitychange", () => body.classList.toggle("sleep", document.hidden));
  const logo = document.querySelector(".brand-title img");
  $("pat").onclick = () => {
    if (!reduced.matches && !body.classList.contains("paused")) {
      logo.animate?.([{transform:"none"}, {transform:"rotate(2deg) translateY(-6px)"},
        {transform:"rotate(-1deg)"}, {transform:"none"}], {duration:500});
      launchFireworks();
    }
    feedback("喵～今天也陪你等好消息！");
  };

  async function illustration(name) {
    const image = new Image();
    image.src = "../assets/" + name + ".webp";
    await image.decode();
    return image;
  }

  // Draw from the public bulletin only. Never snapshot the dashboard or its form fields.
  const card = $("postcard");
  const canvas = $("print");
  let cardIssue;
  function paintCard(sky, cats) {
    showFreshness();
    const row = state.current;
    const previous = state.rows.at(-2);
    const ctx = canvas.getContext("2d");
    const label = (text, x, y, size, color = "#193658", width = 950) => {
      ctx.font = "800 " + size + "px system-ui, sans-serif";
      ctx.fillStyle = color;
      ctx.fillText(text, x, y, width);
    };
    ctx.fillStyle = "#e8f6fb";
    ctx.fillRect(0, 0, 1080, 1080);
    ctx.drawImage(sky, 0, 0, 1080, 410);
    ctx.drawImage(logo, 236, 45, 608, 244);
    ctx.fillStyle = "#fff";
    ctx.beginPath();
    ctx.roundRect(34, 358, 1012, 687, 44);
    ctx.fill();
    label("台灣 EB-3  ｜  " + issue(row) + "排期", 88, 457, 48, "#193658", 650);
    label("TW → USA", 775, 455, 38, "#22778b");
    label("表 A 截止日", 88, 566, 39, "#466586");
    label(valueLabel(row[FIELD]), 82, 710, 104, "#076962", 600);
    label(movement(previous[FIELD], row[FIELD]), 88, 811, 54, "#193658", 600);
    const pose = {advanced:[2,1], same:[1,0], retrogressed:[2,0]}[body.dataset.mood] || [0,0];
    const size = cats.naturalWidth / 3;
    ctx.drawImage(cats, pose[0]*size, pose[1]*size, size, size, 688, 511, 308, 308);
    ctx.strokeStyle = "#9cc2d0";
    ctx.setLineDash([12,10]);
    ctx.beginPath();
    ctx.moveTo(92, 876);
    ctx.lineTo(988, 876);
    ctx.stroke();
    label(state.live ? "黑咪快報  ·  請以美國國務院公告為準" : "備存資料  ·  非即時排期  ·  請核對國務院原文",
      88, 967, 36, state.live ? "#536581" : "#934321");
    canvas.setAttribute("aria-label", $("sharePreview").textContent);
    cardIssue = issue(row, true).replace("/", "-");
  }

  $("makeCard").onclick = async () => {
    if (!state.current) return;
    const button = $("makeCard");
    button.disabled = true;
    try {
      const [sky, cats] = await Promise.all([illustration("tw-usa"), illustration("travel-cats"), logo.decode()]);
      paintCard(sky, cats);
      card.showModal();
    } catch {
      feedback("圖卡暫時無法產生，仍可複製分享文。");
    } finally {
      button.disabled = false;
    }
  };
  $("download").onclick = () => {
    const link = document.createElement("a");
    link.download = "Heimi-" + cardIssue + ".png";
    link.href = canvas.toDataURL("image/png");
    link.click();
  };
})();

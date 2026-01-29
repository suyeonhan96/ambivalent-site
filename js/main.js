(function(){
  "use strict";

  // (patched) shared handle for Q2 background emoticon field
  var bgEmoteOverlay = null;

  // =========================================
  // Utils
  // =========================================
  function $(sel, root){ return (root || document).querySelector(sel); }
  function cssNum(name, fallback){
    try{
      var v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
      if(!v) return fallback;
      var n = parseFloat(v);
      return isFinite(n) ? n : fallback;
    }catch(e){ return fallback; }
  }

  // =========================================
  // Q2 Background Emote Field (Canvas)
  // - MUST NOT block clicks (pointer-events: none)
  // - Visible only during Q2 state (body.bgEmotesOn)
  // =========================================
  function initBgEmoteOverlay(){
    // Canvas is styled via CSS (#bgEmotesCanvas). We only create + draw.
    var canvas = document.getElementById("bgEmotesCanvas");
    if(!canvas){
      canvas = document.createElement("canvas");
      canvas.id = "bgEmotesCanvas";
      canvas.setAttribute("aria-hidden", "true");
      var mount = document.querySelector(".wrap") || document.body || document.documentElement;
      mount.appendChild(canvas);
    }

    // Hard-set safety so it never steals interaction
    canvas.style.pointerEvents = "none";

    var ctx = canvas.getContext("2d");
    if(!ctx){
      return { setActive: function(){} };
    }

    // Use the user's full list (comma-separated) exactly as provided.
    var RAW = ":‑), :), :],(^O^)／, (^o^)／, :->, :>, 8-), 8), :-}, :}, :^), =], =), ^_^, (°o°), :‑D, :D, 8‑D, 8D, =D, =3, c:, xD, X‑D, XD, :-)), :)), :‑(, :(, :‑c, :c, :‑<, :<, :{, :@, :(, ;(, :=(, :’‑), :’), :”D, >:(, >:[, D‑’:, D:<, D:, D=, DX, :‑O, :O, :‑o, :o, :-0, :0, 8‑0, >:O, =O, =o, =0, ;‑), ;), :‑p, :p, (^^ゞ,(^_^;), C:, x‑D,(-_-;),(~_~;), :-], (・.・;),(・_・;),(・・;), ^^;, ^_^;, D8, D;, (#^.^#), (^^;), (^_^)/,  (^^)/, :‑[, :[, :-||, Q.Q, T.T, TnT, :’‑(, :’(, (ー_ー)!!, o_O";
    var TOKENS = tokenizeEmotes(RAW);

    var state = {
  active: false,
  cell: 64,
  cols: 0,
  rows: 0,
  grid: [],
  lastShuffle: 0,

  // reveal/build animation (Q2 only)
  revealStart: 0,
  rowDelay: 260,  // ms per row (bottom -> top)  // slower
  cellDelay: 55,  // ms per cell (left -> right)  // slower
  fadeDur: 1600,   // ms to fully form each cell  // slower
  scale: 1.6
};

    function randToken(){
      return TOKENS[(Math.random() * TOKENS.length) | 0];
    }

// deterministic-ish hash [0,1) for stable per-cell motion
function hash01(n){
  var x = Math.sin(n) * 10000;
  return x - Math.floor(x);
}


    function resize(){
      var nav = document.getElementById("nav");
      var safeBottom = 170;
      if(nav){
        try{ safeBottom = Math.max(140, Math.ceil(nav.getBoundingClientRect().height + 30)); }catch(e){}
      }
      // Canvas spans from top of page down to just above folders
      canvas.style.bottom = safeBottom + "px";

      var w = window.innerWidth;
      var h = Math.max(0, window.innerHeight - safeBottom);
      var dpr = window.devicePixelRatio || 1;

      canvas.width = Math.max(1, Math.floor(w * dpr));
      canvas.height = Math.max(1, Math.floor(h * dpr));
      canvas.style.width = w + "px";
      canvas.style.height = h + "px";
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      // Cell size (kept in a similar range), then distribute a small number of rows across the full height
      state.cell = Math.max(72, Math.min(130, Math.floor(w / 9)));

      // Keep the field sparse and readable (prevents overlaps / clutter)
      state.rows = Math.max(1, Math.min(6, Math.floor(h / (state.cell * 1.20))));
      state.cols = Math.max(4, Math.min(10, Math.floor(w / (state.cell * 1.35))));

      // Add spacing between rows/cols and spread from top to bottom evenly
      state.gapY = Math.max(18, Math.floor((h - (state.rows * state.cell)) / (state.rows + 1)));
      state.gapX = Math.max(18, Math.floor((w - (state.cols * state.cell)) / (state.cols + 1)));

      // Fallbacks if the viewport is tiny
      if(!isFinite(state.gapX) || state.gapX < 10) state.gapX = 10;
      if(!isFinite(state.gapY) || state.gapY < 10) state.gapY = 10;

      var total = state.cols * state.rows;
      state.grid = new Array(total);
      for(var i=0; i<total; i++) state.grid[i] = randToken();
    }

    function draw(t){
      // Always keep RAF running, but only draw when active
      if(state.active){
        var w = canvas.width / (window.devicePixelRatio || 1);
        var h = canvas.height / (window.devicePixelRatio || 1);
        ctx.clearRect(0, 0, w, h);

        var cell = state.cell;
        var gapX = state.gapX || 0;
        var gapY = state.gapY || 0;

        // Field padding so it starts from top and ends above folders
        var startX = gapX;
        var startY = gapY;

        // Base font size (we'll shrink per-emote if needed to avoid overlaps)
        var baseFontPx = Math.max(10, Math.floor(cell * 0.42 * (state.scale || 1)));
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";

        function setFontToFit(token){
          var fp = baseFontPx;
          ctx.font = fp + "px 'Pixeled', monospace";
          var mw = ctx.measureText(token).width;
          var maxW = cell * 0.82; // leave inner padding
          if(mw > maxW){
            fp = Math.max(9, Math.floor(fp * (maxW / mw)));
            ctx.font = fp + "px 'Pixeled', monospace";
          }
          return fp;
        }

        // Discrete step movement to feel "pixel-ish" (tiny global hop)
        var step = ((t / 240) | 0) % 4;
        var ox = 0, oy = 0;
        if(step === 1){ ox = -2; oy = 0; }
        else if(step === 2){ ox = -2; oy = 2; }
        else if(step === 3){ ox = 0; oy = 2; }

        // Build / reveal timing (bottom row -> top row)
        var elapsed = Math.max(0, t - (state.revealStart || 0));
        var rowDelay = state.rowDelay || 260;
        var cellDelay = state.cellDelay || 55;
        var fadeDur  = state.fadeDur  || 1600;

        // Helper hash for stable randomness
        function hash01(n){
          var x = Math.sin(n) * 10000;
          return x - Math.floor(x);
        }

        for(var revealRow=0; revealRow<state.rows; revealRow++){
          var rowBase = elapsed - (revealRow * rowDelay);
          if(rowBase <= 0) continue;

          // actual canvas row index (0=top). revealRow=0 starts at bottom.
          var ry = (state.rows - 1) - revealRow;
          var top = startY + (ry * (cell + gapY));

          for(var cx=0; cx<state.cols; cx++){
            var appearT = rowBase - (cx * cellDelay);
            if(appearT <= 0) continue;

            var a = appearT / fadeDur;
            if(a > 1) a = 1;

            var idx = (ry * state.cols) + cx;
            var token = state.grid[idx];

            var left = startX + (cx * (cell + gapX));
            var x = left + cell/2 + ox;
            var y = top  + cell/2 + oy;

            // Reveal inside the cell like a scanline (from bottom to top)
            var revealH = Math.max(2, Math.min(cell, a * cell));

            // Cell clip so nothing can overlap neighboring emotes
            ctx.save();
            ctx.beginPath();
            ctx.rect(left, top, cell, cell);
            ctx.clip();

            // "Square pixels gather" effect (no circles)
            if(a < 1){
              var specks = 26;
              var pxSize = 3; // visible pixel blocks
              for(var s=0; s<specks; s++){
                var h1 = hash01(idx * 31.17 + s * 7.13);
                var h2 = hash01(idx * 17.93 + s * 11.07);
                var h3 = hash01(idx * 49.01 + s * 3.91);
                var h4 = hash01(idx * 13.77 + s * 19.41);

                // target inside the cell
                var tx = left + (0.10 + 0.80 * h1) * cell;
                var ty = top  + (0.10 + 0.80 * h2) * cell;

                // start farther away, then converge into the cell
                var sx = tx + (h3 - 0.5) * (cell * 2.2);
                var sy = ty + (h4 - 0.5) * (cell * 2.2);

                var px = sx + (tx - sx) * a;
                var py = sy + (ty - sy) * a;

                // While building, fade pixels in
                var alpha = 0.55 * a;
                ctx.fillStyle = "rgba(255,255,255," + alpha + ")";
                ctx.fillRect((px|0), (py|0), pxSize, pxSize);
              }
            }

            // Text appears gradually, clipped to the scanline reveal
            ctx.save();
            ctx.beginPath();
            ctx.rect(left, top + (cell - revealH), cell, revealH);
            ctx.clip();

            // Fit font per token so it doesn't collide visually
            setFontToFit(token);

            // Slight flicker while building
            var flick = (a < 1) ? (0.75 + 0.25 * hash01((t * 0.01) + idx)) : 1;
            var alphaTxt = 0.80 * a * flick;
            ctx.fillStyle = "rgba(255,255,255," + alphaTxt + ")";
            ctx.fillText(token, x, y);

            ctx.restore(); // scanline clip
            ctx.restore(); // cell clip
          }
        }

        // Shuffle occasionally after reveal completes (kept subtle)
        var revealDoneT = (state.rows * (rowDelay)) + (state.cols * (cellDelay)) + (fadeDur);
        if(elapsed > revealDoneT && (t - state.lastShuffle > 520)){
          state.lastShuffle = t;
          var swaps = Math.min(80, Math.max(16, (state.grid.length/20) | 0));
          for(var s=0; s<swaps; s++){
            state.grid[(Math.random() * state.grid.length) | 0] = randToken();
          }
        }
      }

      requestAnimationFrame(draw);
    }

    window.addEventListener("resize", resize);
    resize();
    requestAnimationFrame(draw);

    return {
  setActive: function(on){
    var next = !!on;

    // On activation: restart reveal so emotes "build" bottom-up each time
    if(next && !state.active){
      state.revealStart = performance.now();
      state.lastShuffle = 0;
      for(var i=0; i<state.grid.length; i++) state.grid[i] = randToken();
    }
    state.active = next;
  }
};
  }

  // ✅ 쉼표로 파싱 (무조건 리스트로 반환)
  var EMOTE_TOKENS_DEFAULT = [":)", "T_T", "D8", "^_^"];
  function tokenizeEmotes(raw){
    if(!raw) return EMOTE_TOKENS_DEFAULT.slice();
    var parts = raw.split(",");
    var out = parts.map(function(s){ return s.trim(); }).filter(function(s){ return s.length > 0; });
    return out.length ? out : EMOTE_TOKENS_DEFAULT.slice();
  }

  // =========================================
  // Pixel Cursor
  // =========================================
  function initPixelCursor(){
    var cursorEl = document.getElementById("cursorSquare");
    if(!cursorEl) return;
    var targetX = innerWidth/2, targetY = innerHeight/2;
    var curX = targetX, curY = targetY;
    cursorEl.style.left = targetX + "px"; cursorEl.style.top = targetY + "px";
    var lastTrail = 0;
    var POINTER_SELECTOR = "button, a, .titleImg, .top, .titlebar, .close, [role='button']";

    window.addEventListener("pointermove", function(e){
      targetX = e.clientX; targetY = e.clientY;
      var el = document.elementFromPoint(e.clientX, e.clientY);
      var isPointer = !!(el && el.closest && el.closest(POINTER_SELECTOR));
      cursorEl.classList.toggle("is-pointer", isPointer);
      var now = performance.now();
      if(now - lastTrail > 18){
        lastTrail = now;
        spawnCursorTrail(targetX, targetY, isPointer);
      }
    }, { passive:true });

    function animate(){
      curX += (targetX - curX) * 0.35;
      curY += (targetY - curY) * 0.35;
      cursorEl.style.left = curX + "px"; cursorEl.style.top = curY + "px";
      requestAnimationFrame(animate);
    }
    requestAnimationFrame(animate);
  }
  function spawnCursorTrail(x, y, isPointer){
    var t = document.createElement("div");
    t.className = "cursorTrailPx" + (isPointer ? " is-pointer" : "");
    t.style.left = x + "px"; t.style.top = y + "px";
    document.body.appendChild(t);
    var anim = t.animate([
      { opacity: 0.9, transform: "translate(-50%, -50%) scale(1)" },
      { opacity: 0.0, transform: "translate(-50%, -50%) scale(1.7)" }
    ], { duration: 900, easing: "ease-out", fill: "forwards" });
    anim.onfinish = function(){ t.remove(); };
  }

  // =========================================
  // Face Popup Logic (Top/Bottom Match)
  // =========================================
  // ✅ 처음 로드 시에는 아무 폴더도 선택되지 않은 상태 (전부 folder1)
  var activeKey = null;
  var z = 50;

  // ✅ 하단 폴더 아이콘 (기본/선택 상태)
  var FOLDER1_SRC = "assets/ui/folder1.png";
  var FOLDER2_SRC = "assets/ui/folder2.png";

  function setActive(key){
    activeKey = (typeof key === "string" && key.length) ? key : null;
    var nav = document.getElementById("nav");
    if(!nav) return;
    var btns = nav.querySelectorAll("button[data-key]");
    btns.forEach(function(btn){
      var isActive = (activeKey && btn.dataset.key === activeKey);
      btn.setAttribute("aria-pressed", isActive ? "true" : "false");

      // ✅ 폴더 이미지 토글 (컨텐츠는 그대로, 아이콘만 교체)
      var folderImg = btn.querySelector("img.folder");
      if(folderImg){ folderImg.src = isActive ? FOLDER2_SRC : FOLDER1_SRC; }
    });
  }

  // 1. 단일 윈도우 생성 함수
  function createPopup(src, x, y, titleText){
    var win = document.createElement("div");
    win.className = "win";
    // 화면 밖으로 나가지 않도록 좌표 안전장치 추가는 spawnFace에서 처리하지만,
    // 여기서도 최소한의 방어 코드를 넣을 수 있음.
    win.style.left = x + "px";
    win.style.top  = y + "px";
    win.style.zIndex = (++z) + "";

    // Title Bar
    var bar = document.createElement("div");
    bar.className = "titlebar";
    var title = document.createElement("div");
    title.textContent = (String(titleText).endsWith("?") ? titleText : (titleText + "?"));
    title.style.opacity = "0.9";
    var close = document.createElement("button");
    close.className = "close";
    close.textContent = "×";

    close.addEventListener("pointerdown", function(ev){ ev.stopPropagation(); });
    close.addEventListener("click", function(ev){ 
      ev.stopPropagation(); 
      win.remove(); 
    });

    bar.appendChild(title); bar.appendChild(close);

    // Content
    var content = document.createElement("div");
    content.className = "content";
    var card = document.createElement("div");
    card.className = "card";

    // If src is an array, render multiple images in ONE popup (top+bottom paired)
    var sources = (Array.isArray(src) ? src : [src]);

    // If paired images (top+bottom), stack vertically (top above bottom)
    if(sources.length > 1){
      card.style.flexDirection = "column";
      card.style.alignItems = "center";
    }

    card.style.lineHeight = "0";
    var imgs = [];

    sources.forEach(function(s, idx){
      var img = document.createElement("img");
      img.src = s;
      img.alt = titleText;
      img.decoding = "async";
      img.style.display = "block";
      // Seamless stack for top+bottom (no extra spacing)
      if(idx > 0) img.style.marginTop = "-2px";
      imgs.push(img);
      card.appendChild(img);
    });

    content.appendChild(card);
    win.appendChild(bar); win.appendChild(content);
    document.body.appendChild(win);

    // Keep bottom icon area visible: clamp popup so it won't cover the folders
    (function(){
      var navSafe = 170; // height reserved for bottom folder row
      function clamp(){
        var maxLeft = window.innerWidth - win.offsetWidth - 10;
        var maxTop  = window.innerHeight - navSafe - win.offsetHeight - 10;
        if(maxLeft < 10) maxLeft = 10;
        if(maxTop < 10) maxTop = 10;
        var left = Math.min(Math.max(10, win.offsetLeft), maxLeft);
        var top  = Math.min(Math.max(10, win.offsetTop),  maxTop);
        win.style.left = left + "px";
        win.style.top  = top  + "px";
      }
      clamp();
      imgs.forEach(function(im){ im.addEventListener("load", clamp); });
    })();

    // Dragging
    win.addEventListener("pointerdown", function(){ win.style.zIndex = (++z) + ""; });
    var dragging = false, ox = 0, oy = 0;

    bar.addEventListener("pointerdown", function(ev){
      if(ev.target.closest(".close")) return; 

      dragging = true; win.style.zIndex = (++z) + "";
      ox = ev.clientX - win.offsetLeft; oy = ev.clientY - win.offsetTop;
      try{ bar.setPointerCapture(ev.pointerId); }catch(_){}
      ev.preventDefault();
    });
    bar.addEventListener("pointermove", function(ev){
      if(!dragging) return;
      win.style.left = (ev.clientX - ox) + "px"; win.style.top = (ev.clientY - oy) + "px";
    });
    bar.addEventListener("pointerup", function(){ dragging = false; });

    win.addEventListener("dblclick", function(ev){ ev.stopPropagation(); win.remove(); });
  }

  // 2. 얼굴 세트(Top + Bottom) 생성 함수
  function spawnFace(key){
    // Top/Bottom assets are shared across all icons (assets/emoticons/top1..top13, bottom1..bottom9)
    var tIdx = Math.floor(Math.random() * 17) + 1;
    var bIdx = Math.floor(Math.random() * 15) + 1;

    var topSrc = "assets/emoticons/top" + tIdx + ".png";
    var botSrc = "assets/emoticons/bottom" + bIdx + ".png";

    var winW = window.innerWidth;
    var winH = window.innerHeight;

    // 위치 제한 (안전 영역 확보)
    var safeW = Math.max(100, winW - 400); 
    var safeH = Math.max(100, winH - 700); 

    var startX = 20 + Math.random() * safeW; 
    var startY = 20 + Math.random() * safeH; 

    // 간격
    var gap = 320 + Math.random() * 50; 

    // 제목에서 (TOP), (BOTTOM) 제거하고 감정 이름만 표시
    createPopup([topSrc, botSrc], startX, startY, key.toUpperCase());
}

  function initClickSpawn(){
    document.addEventListener("click", function(e){
      if(e.target.closest(".nav") || e.target.closest(".win") || e.target.closest(".top")) return;
      // 배경 클릭 시 현재 선택된 감정의 얼굴 생성 (랜덤 위치)
      spawnFace(activeKey);
    });
  }

  function initNav(){
    var nav = document.getElementById("nav");
    if(!nav) return;
    nav.querySelectorAll("button").forEach(function(btn){
      btn.addEventListener("click", function(e){
        e.stopPropagation(); 
        var key = btn.dataset.key; // HTML에서 설정한 'scared', 'disgusted' 등이 들어옴
        setActive(key);
        spawnFace(key);

      });
    });
  }

  // =========================================
  // Pixel Band
  // =========================================
  function initPixelBand(){
    var canvas = document.getElementById("pixelBand");
    if(!canvas) return;
    var ctx = canvas.getContext("2d", { alpha:true });

    var cols = 0, rows = 0;
    var grid = []; 
    var CELL = 24; // 픽셀 크기 24px로 확대
    var BAND_H = 400; 
    
    var textStripCtx = null;
    var textStripW = 0;
    var scrollX = 0; 
    
    var mode = "NOISE"; 
    var morphStartTime = 0;
    var isHover = false;
    var noiseOffset = 0;

    var EMOTE_SCALE = 0.5;
    var BAND_DENSITY = 0.4;
    var MORPH_DURATION = 500; 

    function refreshConfig(){
      CELL = cssNum("--px-cell", 24);
      BAND_H = window.innerHeight; 
      EMOTE_SCALE = cssNum("--emote-scale", 0.5);
      BAND_DENSITY = cssNum("--band-density", 0.4);
    }

    function idx(x,y){ return y*cols + x; }
    function inBounds(x,y){ return x>=0 && x<cols && y>=0 && y<rows; }

    function buildTextStrip(){
      var el = $(".centerEmotes .emote");
      var raw = el ? el.textContent : "";
      var tokens = tokenizeEmotes(raw);
      var tempC = document.createElement("canvas");
      var tCtx = tempC.getContext("2d");
      var h = Math.floor(BAND_H / CELL); 
      var fontPx = Math.floor(h * CELL * EMOTE_SCALE);
      tCtx.font = fontPx + "px 'Pixeled', monospace";
      var totalW = 0; var GAP = 80; 
      tokens.forEach(function(t){ totalW += tCtx.measureText(t).width + GAP; });
      totalW = Math.max(totalW, 100);
      tempC.width = totalW; tempC.height = h * CELL;
      tCtx = tempC.getContext("2d");
      tCtx.font = fontPx + "px 'Pixeled', monospace";
      tCtx.fillStyle = "#fff"; tCtx.textBaseline = "middle";
      var cx = 0;
      tokens.forEach(function(t){
        tCtx.fillText(t, cx, tempC.height/2); cx += tCtx.measureText(t).width + GAP;
      });
      textStripCtx = tCtx; textStripW = totalW;
    }

    function resize(){
      refreshConfig();
      var dpr = window.devicePixelRatio || 1;
      var w = document.documentElement.clientWidth;
      canvas.width = Math.floor(w * dpr); canvas.height = Math.floor(BAND_H * dpr);
      canvas.style.height = BAND_H + "px"; 
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      cols = Math.ceil(w / CELL) + 1; rows = Math.ceil(BAND_H / CELL);
      grid = new Array(cols * rows);
      for(var i=0; i<grid.length; i++){
        grid[i] = { 
          val: Math.random() < BAND_DENSITY ? 1 : 0, 
          locked: false, 
          noise: Math.random() // 각 픽셀마다 랜덤한 오프셋 부여
        };
      }
      buildTextStrip();
    }

    function isTextPixel(gx, gy, offsetX){
      if(!textStripCtx) return false;
      var tx = Math.floor((gx * CELL + offsetX) % textStripW);
      var ty = Math.floor(gy * CELL);
      if(tx < 0) tx += textStripW;
      var pixel = textStripCtx.getImageData(tx, ty, 1, 1).data;
      return pixel[3] > 100;
    }

    // 🔴 최적화: 탐색 반경 줄이고 횟수 제한하여 버벅임 감소
    function tryStealFromNeighbor(centerIdx){
      var cx = centerIdx % cols; var cy = Math.floor(centerIdx / cols); var radius = 3; // 반경 축소
      for(var k=0; k<4; k++){ // 탐색 횟수 감소
        var r = 1 + (Math.random() * radius)|0;
        var angle = Math.random() * Math.PI * 2;
        var dx = Math.round(Math.cos(angle) * r); var dy = Math.round(Math.sin(angle) * r);
        var nx = cx + dx; var ny = cy + dy;
        if(inBounds(nx,ny)){
          var nIdx = idx(nx,ny);
          if(grid[nIdx].val > 0.5 && !grid[nIdx].locked){
            grid[nIdx].val = 0; return true;
          }
        }
      }
      return false;
    }

    function tick(now){
      noiseOffset += 2;
      // Pixel band removed: keep ONLY the moving emoticon text on hover.
      mode = isHover ? "SLIDE" : "NOISE";

      if(mode === "SLIDE") scrollX += 4;

// 🔴 랜덤성 추가: flowX 계산에 랜덤 요소 강화
      for(var y=0; y<rows; y++){
        for(var x=0; x<cols; x++){
          var i = idx(x,y); var cell = grid[i];
          if(mode === "NOISE"){
            // no band/noise when not hovering: keep canvas blank
            cell.locked = false;
            cell.val = 0;
          } else if (mode === "SLIDE"){
            var isTxt = isTextPixel(x, y, scrollX);
            var targetVal = isTxt ? 1 : 0;
            cell.val += (targetVal - cell.val) * 0.4; cell.locked = isTxt;
          }
        }
      }
      ctx.clearRect(0, 0, canvas.width/window.devicePixelRatio, canvas.height/window.devicePixelRatio);
      for(var y=0; y<rows; y++){
        for(var x=0; x<cols; x++){
          var i = idx(x,y); var v = grid[i].val;
          if(v > 0.05){
            var distY = Math.abs(y - rows/2) / (rows/2); 
            // 🔴 투명도 0.4 적용 (은은하게)
            var alpha = v * (1 - distY*0.6) * 0.4; 
            ctx.fillStyle = "rgba(255, 255, 255, " + alpha + ")";
            ctx.fillRect(x*CELL, y*CELL, CELL, CELL);
          }
        }
      }
      requestAnimationFrame(tick);
    }

    var titleArea = $(".top"); 
    if(titleArea){
      titleArea.addEventListener("mouseenter", function(){ isHover = true; document.body.classList.add("show-emotes"); });
      titleArea.addEventListener("mouseleave", function(){ isHover = false; document.body.classList.remove("show-emotes"); });
    }
    window.addEventListener("resize", resize);
    
    // 🔴 중요: 즉시 실행 (폰트 로딩 대기 삭제)
    resize(); 
    tick(performance.now());
    
    // 혹시 폰트가 나중에 로딩되면 다시 리사이즈
    if(document.fonts){ document.fonts.ready.then(resize); }
  }

  
  // =========================================
  // Center Popup (fixed, no hover emoticon slide)
  // =========================================
  function initCenterWin(){
    var win = document.getElementById("centerWin");
    if(!win) return;

    var close = win.querySelector(".close");
    if(close){
      close.addEventListener("pointerdown", function(ev){ ev.stopPropagation(); });
      close.addEventListener("click", function(ev){
        ev.stopPropagation();
        win.style.display = "none";
      });
    }

    // Center popup: switch Q1 <-> Q2 on button click (resume -> back)
    var img = win.querySelector(".qImg");
    var btn = win.querySelector(".resumeBtn");
    if(img && btn){
      win.dataset.centerState = win.dataset.centerState || "q1";
      btn.addEventListener("click", function(ev){
        ev.preventDefault();
        ev.stopPropagation();

        var state = win.dataset.centerState || "q1";
        if(state === "q1"){
          img.src = "assets/ui/Q2.png";
          img.alt = "Q2";
          btn.textContent = "back";
          win.dataset.centerState = "q2";
        }else{
          img.src = "assets/ui/Q1.png";
          img.alt = "Q1";
          btn.textContent = "resume";
          win.dataset.centerState = "q1";
        }


        // (4) Toggle background emote field only on Q2
        var isQ2 = (win.dataset.centerState === "q2");
        document.body.classList.toggle("bgEmotesOn", isQ2);
        if(bgEmoteOverlay){ bgEmoteOverlay.setActive(isQ2); }
      });
    }
  }

// =========================================
  // Boot
  // =========================================
  document.addEventListener("DOMContentLoaded", function(){
    // Custom pixel cursor (required because CSS hides the system cursor)
    initPixelCursor();

    // Center popup close button (kept as-is)
    initCenterWin();

    // BG emote field (hidden until Q2)
    bgEmoteOverlay = initBgEmoteOverlay();
    if(bgEmoteOverlay){ bgEmoteOverlay.setActive(false); }
    document.body.classList.remove("bgEmotesOn");


    // Bottom nav folders -> popups
    initNav();

    // Background click spawn is intentionally disabled
    // initClickSpawn();

    // Pixel band (currently blank unless hover triggers exist)
    initPixelBand();

    // Initial folder state
    setActive(activeKey);
  });
})();
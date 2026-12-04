/* ═══════════ 梦华经纬 · 汴京舆图（L.CRS.Simple 示意平面） ═══════════
   外城/旧城/大内三层城垣 · 御街轴线 · 穿城四河（线层）· 城门符号（分级）
   · 街市点（按类着色，径=条目字数量级）· 分层开关（城垣/城门/河道/街市）
   坐标=build_data.py 示意米制（x 东 y 北）；传 Leaflet 用 [y, x] */

const MHMAP = (() => {
  let map, selId = null, hlId = null;
  let onPlace = null, onGate = null, onRiver = null;
  const layers = {};          /* wall/gate/river/place/focus */
  const visible = { wall: true, gate: true, river: true, place: true };

  const ll = p => [p[1], p[0]];                       /* [x,y] → latLng */
  const catColor = c => CAT_COLORS[c] || "#8e2b22";
  const radiusOf = p => Math.max(6, Math.min(16, Math.sqrt((p.chars || 300) / 22)));

  function init() {
    map = L.map("map", {
      crs: L.CRS.Simple,
      attributionControl: false, zoomControl: true,
      minZoom: MH_CONF.minZoom, maxZoom: MH_CONF.maxZoom,
      zoomSnap: 0.25, zoomDelta: 0.5,
      center: ll(MH_CONF.homeView.center), zoom: MH_CONF.homeView.zoom,
      /* maxBounds 须大于最小级别下的整幅视窗（1440×900 @-3.5 ≈ 16.3×10.2km），否则取景被拉偏 */
      maxBounds: L.latLngBounds(ll([-3600, -3300]), ll([12000, 8100])),
      maxBoundsViscosity: .7,
    });
    ["wall", "gate", "river", "place", "focus"].forEach(k => {
      layers[k] = L.layerGroup().addTo(map);
    });
    renderCity();
    renderGates();
    renderRivers();
    renderPlaces();
    /* 用户尚未动图时，窗口尺寸变化（含移动端转屏）重新取景；动过则尊重用户 */
    map.on("zoomstart movestart", () => { if (!fitting) userMoved = true; });
    /* 避让在移动结束后跑（缩放结束必伴随 moveend）：遮挡集含已开面板与随视图移动的标签边线，平移后也会变 */
    map.on("moveend", declutterLabels);
    /* 面板开合不触发 moveend，但它是遮挡物——class 一变即按面板终位重排（面板量布局盒，见 declutterLabels） */
    const pn0 = document.getElementById("panel");
    if (pn0) new MutationObserver(declutterLabels)
      .observe(pn0, { attributes: true, attributeFilter: ["class"] });
    /* 手机纲目抽屉开合同理：body.rail-open 一变即排一次（收起那一拍抽屉还在原位，隐着的照旧），滑动 300ms 收尾再排一次 */
    new MutationObserver(() => { declutterLabels(); setTimeout(declutterLabels, 330); })
      .observe(document.body, { attributes: true, attributeFilter: ["class"] });
    map.on("resize", () => {
      if (userMoved || !map) return;
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => fitHome(false), 160);
    });
    fitHome(false);
  }

  /* 界面遮挡区 → fitBounds 内边距：地图通栏 fixed，左栏/顶栏/底栏压在上面，取景须避开（按实际 DOM 量，不手填） */
  function uiInsets() {
    const edge = (sel, k) => {
      const e = document.querySelector(sel);
      return e ? Math.round(e.getBoundingClientRect()[k]) : 0;
    };
    const railRight = Math.min(Math.max(0, edge("#rail", "right")), window.innerWidth * .3);
    const top = Math.max(edge("#modes", "bottom"), edge("#searchwrap", "bottom"), 0);
    const fbarTop = edge("#fbar", "top");
    const bottom = fbarTop > 0 ? Math.max(0, window.innerHeight - fbarTop) : 0;   // 无底栏（断言页简化 DOM）即 0，否则底边距=整屏高、可用高度为负
    /* 左侧多留 24px：宽度受限时最西的点贴着栏缘，其上方居中的寺名/地名会被栏压掉半截 */
    return { paddingTopLeft: [railRight + 24, top + 6], paddingBottomRight: [8, bottom + 6] };
  }

  /* 面板遮挡下的可视留白（旗舰站 viewInsets 同构——建站时未抄全，此前点目标一律按整窗居中：
     面板开着时目标挤在可视地图区右侧，离面板左缘只有百余像素）。
     open：true = 随后必开面板（本站点飞行无不如此——openPlace / openGate / openRiver 皆先飞后开面板）。
     面板按布局盒量（offsetLeft / offsetTop），不受滑入动画进度影响。
     窄屏面板若在底部成抽屉（布局盒上缘落在容器下段）→ 让下；否则是右侧卷宗 → 让右。面板横跨整幅时无可让之位，不让。 */
  function viewInsets(open) {
    const sz = map.getSize(), ins = { l: 24, t: 92, r: 12, b: 50 };
    const rr = document.getElementById("rail"), pn = document.getElementById("panel");
    const tg = document.getElementById("railtoggle");
    /* 手机抽屉态（「纲目」按钮显示着）：面板开着、随后必开，或抽屉正拉着（取景由抽屉里的点击触发，面板随即开、抽屉即收）——只留基础留白；
       平时只让「纲目」按钮。不按拉开的抽屉 / 挪到抽屉右沿的按钮量：取景那一拍它们随即退场，按它们让位，关面板后目标偏到一侧
       （寰宇实测：留白 282px，一道的州印挤在右侧 96px 窄带里）。屏外的左栏不能量矩形：宽度照旧 >0，滑动途中还量到半截 */
    if (tg && getComputedStyle(tg).display !== "none") {
      if (open === true || pn.classList.contains("open") || document.body.classList.contains("rail-open")) { /* 不让 */ }
      else ins.l = Math.max(ins.l, tg.getBoundingClientRect().right + 12);
    } else if (rr && rr.getBoundingClientRect().width > 0) ins.l = Math.max(ins.l, rr.getBoundingClientRect().right + 24);
    /* 显示与否看 getClientRects（display:none 即 0）——fixed 定位的元素 offsetParent 恒为 null，拿它判断会把面板整段跳过 */
    if (pn && pn.getClientRects().length && (open === true || pn.classList.contains("open"))){
      /* 抽屉还是卷宗看布局盒上缘：抽屉贴底（上缘落在容器下段），卷宗自顶栏下沿起。不能问计算样式 top 是否为 auto——
         定位元素的 top 解析值是用值（像素），抽屉也返回 "248px" */
      if (pn.offsetTop > sz.y * .25) ins.b = Math.max(ins.b, sz.y - pn.offsetTop + 12);
      else ins.r = Math.max(ins.r, sz.x - pn.offsetLeft + 12);
    }
    /* 留白不按比例收（旗舰的 .58/.6 收缩在这里反而不利）：窗口越窄，收剩的偏移越把目标推向面板边线、把取景挤到面板底下
       （梦华实测：1100 宽落点偏离带正中 47px；390 手机全屏卷宗下落点 x=95，正中应为 201）。只在面板横跨整幅（窄屏全屏卷宗，左右无可让之位）或竖跨整幅时不让——
       关掉面板后目标仍在正中 */
    if (ins.l + ins.r >= sz.x) ins.r = 12;
    if (ins.t + ins.b >= sz.y) ins.b = 50;
    return ins;
  }

  /* 点目标飞行：视心 = 目标 + (r−l)/2, (b−t)/2，目标即落在未被遮挡区的中心。
     按飞行收尾的那一级投影（旗舰 safeFlyTo 同口径）：动画态 flyTo 收尾不经 _limitZoom、不吸附缩放，传入级数原样生效
     （河道 −0.4 若先吸附到 −0.5 再投影，偏移多出 2^0.1 倍、目标偏 12px）；仅 animate:false / 无 3D 变换
     （flyTo 转交 setView、会吸附）才按吸附后的级别投影 */
  function flyFocus(pos, zoom, opts) {
    const i = viewInsets(true), any3d = L.Browser.any3d, snap = any3d ? map.options.zoomSnap : 1;
    const z = (any3d && !(opts && opts.animate === false)) || !snap ? zoom
      : Math.max(map.getMinZoom(), Math.min(map.getMaxZoom(), Math.round(zoom / snap) * snap));
    const p = map.project(ll(pos), z);
    p.x += (i.r - i.l) / 2; p.y += (i.b - i.t) / 2;
    map.flyTo(map.unproject(p, z), zoom, opts);
  }

  /* 全城实界：外城 ∪ 街市点（虹桥在东墙外、金明池/琼林苑在西墙外；范围出自数据，不手填坐标） */
  function cityContentBounds() {
    return L.latLngBounds(MHZ.city.waicheng.concat(MHZ.places.map(p => p.pos)).map(ll));
  }

  let homeView = null, userMoved = false, fitting = false, resizeTimer = 0;
  function fitHome(animate) {
    if (!map) return;
    fitting = true;
    try {
      map.fitBounds(cityContentBounds(), Object.assign({ animate: !!animate, duration: .8 }, uiInsets()));
      homeView = { center: map.getCenter(), zoom: map.getZoom() };
    } finally {
      fitting = false;
    }
  }

  /* ── 标签避让：按优先级贪心放置，与已放者相交即隐藏（缩放结束后跑一次） ──
     优先级：城名/水名/主城门（常显）> 选中街市 > 街市名 > 次要门（角门子等）。
     全城取景后大内三门（左掖/宣德/右掖）相距仅 47px、旧城东北街市点成簇，不避让即互压 */
  /* 文字盒 = 边框盒去内边距与边线。不按面积比例判遮挡：同款标签「河內」只被面板压去三成面积，「內」字却少了三分之一（汉志实测）；
     只压到内边距的留着 */
  function textBox(el){
    const r = el.getBoundingClientRect(), cs = getComputedStyle(el), n = s => parseFloat(s) || 0;
    const l = n(cs.paddingLeft) + n(cs.borderLeftWidth), t = n(cs.paddingTop) + n(cs.borderTopWidth);
    const rr = n(cs.paddingRight) + n(cs.borderRightWidth), b = n(cs.paddingBottom) + n(cs.borderBottomWidth);
    return { left: r.left + l, top: r.top + t, right: r.right - rr, bottom: r.bottom - b };
  }
  function declutterLabels() {
    if (!map) return;
    const mc = map.getContainer();
    const pri = e => e.classList.contains("hl") ? 1
      : e.classList.contains("jielab") ? 2
      : e.classList.contains("gatesym") && e.classList.contains("dim") ? 3 : 0;
    const els = Array.from(mc.querySelectorAll(
      ".gatesym, .jielab, .citylab, .riverlab, .axislab, .guolab, .pooletlab"));
    els.forEach(e => { e.style.display = ""; });
    /* 界面遮挡物（左栏/页签/检索框/底栏/图例/循读栏/已开面板）：探进文字盒超过 2px 才整条隐去，只压到内边距的留着。
       原先界面不算遮挡，锚点落在边线附近的标签被切掉半截 */
    const obst = ["#rail", "#railtoggle", "#modes", "#searchwrap", "#fbar", "#layerbox", "#readerbar:not(.hidden)", "#map .leaflet-control-zoom"]
      .map(s => document.querySelector(s))
      .filter(e => e && e.getBoundingClientRect().width > 0)
      .map(e => e.getBoundingClientRect());
    /* 已开面板量布局盒（offsetLeft / offsetWidth，与 viewInsets 同法），不量 getBoundingClientRect：滑入是 transform 过渡，
       开屏负载重时会拖过 1 秒——「class 变化后等一拍再排」与飞行收尾的 moveend 都可能落在滑入途中，量到的是途中的矩形，
       终位之下的标签没隐去、此后再无人排（寰宇 5 次漏 3 次、伽蓝降速 6 次漏 6 次）。布局盒不受变换影响 */
    const pn = document.getElementById("panel");   // fixed 定位：offsetParent 为 null，offset 即视口坐标（页面不滚动）
    if (pn && pn.classList.contains("open"))
      obst.push({ left: pn.offsetLeft, top: pn.offsetTop, right: pn.offsetLeft + pn.offsetWidth, bottom: pn.offsetTop + pn.offsetHeight });
    /* 窗口边同理：文字盒越出地图容器超过 2px，露出的也是半截（长条标注「外城（方圓四十里）」在手机上被右缘切去大半）。容器之外按四条遮挡带算，与界面遮挡物走同一条判法 */
    const cr = mc.getBoundingClientRect();
    obst.push(
      { left: cr.left - 1e4, top: cr.top - 1e4, right: cr.left, bottom: cr.bottom + 1e4 },
      { left: cr.right, top: cr.top - 1e4, right: cr.right + 1e4, bottom: cr.bottom + 1e4 },
      { left: cr.left - 1e4, top: cr.top - 1e4, right: cr.right + 1e4, bottom: cr.top },
      { left: cr.left - 1e4, top: cr.bottom, right: cr.right + 1e4, bottom: cr.bottom + 1e4 });
    const placed = [];
    els.map(e => ({ e, p: pri(e), r: e.getBoundingClientRect() }))
      .filter(o => o.r.width > 0)
      .sort((a, b) => a.p - b.p)
      .forEach(o => {
        const r = o.r, g = 2;
        const hit = placed.some(p => r.left < p.right + g && r.right > p.left - g
                                     && r.top < p.bottom + g && r.bottom > p.top - g);
        const c = textBox(o.e);
        const buried = obst.some(p => Math.min(c.right, p.right) - Math.max(c.left, p.left) > 2
                                  && Math.min(c.bottom, p.bottom) - Math.max(c.top, p.top) > 2);
        if (hit || buried) o.e.style.display = "none";
        else placed.push(r);
      });
  }

  /* ── 城市骨架（城垣层） ── */
  function renderCity() {
    const c = MHZ.city;
    L.polygon(c.waicheng.map(ll), { className: "wallface", color: "#9a8f6d", weight: 3.4,
      fill: true, fillColor: "#efe9d2", fillOpacity: .28 })
      .bindTooltip(`外城（新城）· ${c.waicheng_att}`, { direction: "top", sticky: true })
      .addTo(layers.wall);
    L.polygon(c.jiucheng.map(ll), { className: "innerface", color: "#6e5a35", weight: 2.4,
      fillColor: "#efe9d2", fillOpacity: .4 })
      .bindTooltip(`旧京城 · ${c.jiucheng_att}`, { direction: "top", sticky: true })
      .addTo(layers.wall);
    L.polygon(c.danei.map(ll), { className: "daneiface", color: "#7e2b1f", weight: 2,
      fillColor: "#c8a06a", fillOpacity: .45 })
      .bindTooltip(`大内 · ${c.danei_att}`, { direction: "top", sticky: true })
      .addTo(layers.wall);
    label((0 + 8800) / 2, -320, "外城（方圓四十餘里 · 城濠曰護龍河）", "guolab", layers.wall);
    label(4100, 1900, "旧 城", "citylab small", layers.wall);
    label(4400, 3600, "大内", "citylab", layers.wall);
    /* 御街中轴 */
    L.polyline(c.yujie.map(ll), { color: "#a8874a", weight: 3, dashArray: "12 7",
      opacity: .9 }).bindTooltip("御街（宣德樓—州橋—朱雀門—南薰門）",
      { direction: "top", sticky: true }).addTo(layers.wall);
    label(4400, 1200, "御  街", "axislab", layers.wall);
  }

  function label(x, y, text, cls, layer) {
    L.marker(ll([x, y]), {
      icon: L.divIcon({ className: "", html: `<span class="${cls}">${text}</span>`, iconSize: null }),
      interactive: false,
    }).addTo(layer);
  }

  /* ── 城门（城门层；外城=常显符号，旧城/大内略小） ── */
  function renderGates() {
    layers.gate.clearLayers();
    MHZ.gates.forEach(g => {
      const minor = g.name.includes("角門子");
      const m = L.marker(ll(g.pos), {
        icon: L.divIcon({
          className: "",
          html: `<span class="gatesym w${g.wall}${minor ? " dim" : ""}">${g.name}</span>`,
          iconSize: null, iconAnchor: [0, 0],
        }),
      });
      m.bindTooltip(`<b>${g.name}</b> · ${g.wall === "大内" ? "宫门" : g.wall + "城"}${g.side ? "·" + g.side + "壁" : ""}<br>` +
        `<span class="tipatt">${g.att.replace(/·/g, "；")}</span><br>全书提及 ${g.mention} 次 · src:derived`,
        { direction: "top", opacity: .96, className: "ftip" });
      m.on("click", () => onGate && onGate(g));
      m.addTo(layers.gate);
    });
  }

  /* ── 河道（线层：四穿城河 + 桥名 tooltip） ── */
  function renderRivers() {
    MHZ.rivers.forEach(r => {
      L.polyline(r.pts.map(ll), { className: "riverline", color: "#3d6a7d", weight: r.key === "bian" ? 5 : 3.4,
        opacity: .72, smoothFactor: 1 })
        .bindTooltip(`<b>${r.name}</b> · ${r.att}<br>` +
          `<span class="tipatt">${r.batt.split("·")[0]}（桥 ${r.bridges.length} 座）</span><br>` +
          `全书提及 ${r.mention} 次 · src:derived`,
          { direction: "top", sticky: true, opacity: .96, className: "ftip" })
        .on("click", () => onRiver && onRiver(r))
        .addTo(layers.river);
      const mid = r.pts[Math.floor(r.pts.length / 2)];
      if (r.key === "bian") {
        label(6900, 2455, "汴  河", "riverlab", layers.river);
      } else {
        label(mid[0] + (r.key === "jinshui" ? 260 : 130),
              mid[1] + (r.key === "cai" ? -180 : 110), r.name, "riverlab", layers.river);
      }
    });
    /* 金明池水面（汴京西郊 · 卷七） */
    L.polygon([[-2100, 1900], [-700, 1900], [-700, 2450], [-2100, 2450]].map(ll),
              { className: "poolface", strokeDashArray: "5 5" })
      .bindTooltip("金明池 · 卷七「池在順天門街北周圍約九里三十歩」", { direction: "top" })
      .addTo(layers.river);
    label(-1400, 2175, "金明池", "pooletlab", layers.river);
  }

  /* ── 街市点（按类着色 · 径=挂接块字数） ── */
  function renderPlaces() {
    layers.place.clearLayers();
    MHZ.places.forEach(p => {
      const sel = p.id === selId;
      const dot = L.circleMarker(ll(p.pos), {
        radius: radiusOf(p) + (sel ? 3 : 0),
        color: sel ? "#b23a2e" : "#f6f3e6",
        weight: sel ? 2.6 : 1.6,
        fillColor: catColor(p.cat), fillOpacity: .92,
        className: "jiedot",
      });
      dot.bindTooltip(
        `<b style="font-family:KaiTi,serif;font-size:14px;letter-spacing:2px">${p.name}</b>` +
        ` <span style="color:#84929a">卷${p.vol}·${VOL_NAMES[p.vol]}</span><br>` +
        `<span class="tipatt">${p.att.split("·")[0]}</span><br>` +
        `条目 ${p.chars || ""}字 · 全书出场 ${p.mention} 次 · src:derived`,
        { direction: "top", opacity: .96, className: "ftip" });
      dot.on("click", () => onPlace && onPlace(p));
      dot.addTo(layers.place);
      L.marker(ll([p.pos[0], p.pos[1] + 42]), {
        icon: L.divIcon({ className: "", iconSize: null,
          html: `<span class="jielab${p.id === hlId ? " hl" : ""}" data-pid="${p.id}">${p.name}</span>` }),
        interactive: false,
      }).addTo(layers.place);
    });
    declutterLabels();
  }

  /* ── 分层开关 ── */
  function toggleLayer(key, on) {
    visible[key] = on;
    if (!map || !layers[key]) return;
    if (on) map.addLayer(layers[key]);
    else map.removeLayer(layers[key]);
    declutterLabels();
  }

  /* ── 选中 / 高亮 / 飞行 ── */
  function selectPlace(id, opt = {}) {
    selId = id;
    renderPlaces();
    const p = MHZ.places.find(x => x.id === id);
    if (p && opt.fly !== false && map) {
      flyFocus(p.pos, Math.max(map.getZoom(), -0.5), { duration: .9 });
    }
    focusRing(p);
  }

  function focusRing(p) {
    if (!layers.focus) return;
    layers.focus.clearLayers();
    if (!p) return;
    L.circleMarker(ll(p.pos), {
      radius: radiusOf(p) + 9, color: "#b23a2e", weight: 1.6,
      fill: false, dashArray: "4 4", className: "focusring",
    }).addTo(layers.focus);
  }

  function highlight(id, on) {
    hlId = on ? id : null;
    renderPlaces();
  }

  function flyTo(pos, zoom) {
    if (!map) return;
    flyFocus(pos, zoom != null ? zoom : Math.max(map.getZoom(), -0.5), { duration: .9 });
  }

  function fitAll() {
    if (!map) return;
    /* 全图 = 外城 + 四河出城段；同样避开界面遮挡区（含已开的面板） */
    const i = viewInsets();
    map.fitBounds(L.latLngBounds(ll([-2300, -1000]), ll([10100, 5000])),
      { animate: true, duration: .8, paddingTopLeft: [i.l, i.t], paddingBottomRight: [i.r, i.b] });
  }

  function home() {
    if (!map) return;
    if (!homeView) { fitHome(true); return; }
    map.flyTo(homeView.center, homeView.zoom, { duration: .8 });
  }

  return {
    init, selectPlace, highlight, flyTo, fitAll, home, renderPlaces,
    toggleLayer, get visible() { return visible; },
    get map() { return map; },
    set onPlace(fn) { onPlace = fn; },
    set onGate(fn) { onGate = fn; },
    set onRiver(fn) { onRiver = fn; },
  };
})();
window.MHMAP = MHMAP;

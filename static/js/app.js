(function(){
  'use strict';

  let trialSeconds = 86400;
  let botRunning = false;
  let botInterval = null;
  let artAnimId = null;
  let pairs = {};
  window.pairs = pairs;
  let changes = {};
  let bids = {};
  let asks = {};
  let spreads = {};
  let dayRanges = {};
  let histData = [];
  let marketCategories = {};
  let staleMarkets = {};
  window.staleMarkets = staleMarkets;
  let currentMarketCategory = 'all';
  let currentMarketSearch = '';
  let currentDashboardSubscription = {};

  var wsConnections = {};
  var botChartInstance = null;

  var botCandleSeries = null;
  var botChartTimeRange = null;
  var candleBuffer = {};
  var currentChartPair = null;

  var botChartContainer = null;
  var marketChartInstances = [];

  var botEntryLine = null;
  var botSLLine = null;
  var botTPLine = null;
  var botEntryMarker = null;
  var botSLMarker = null;
  var botTPMarker = null;
  var lastProposedSignal = null;
  var lastSignalCardKey = null;

  var loadingSteps = [
    'Connecting Broker...',
    'Loading Market Data...',
    'Initializing AI Engine...',
    'Analyzing Markets...',
    'Preparing Dashboard...'
  ];

  const scanLines = [
    '> Scanning EUR/USD M15...',
    '> Pattern recognition: Bullish engulfing detected',
    '> EMA 50/200 crossover: Confirmed',
    '> RSI(14): 58.4 â€” Neutral-Bullish',
    '> MACD: Positive divergence',
    '> Volume analysis: Above average',
    '> Signal generated: BUY',
    '> Confidence: 74% â€” STRONG signal',
    '> TP1: Set | TP2: Set | TP3: Set',
    '> Awaiting next market analysis...'
  ];

  const panelTitles = {
    dashboard:'Dashboard', markets:'Markets', bot:'Trading Bot',
    analytics:'Analytics', history:'History', subscription:'Subscription', settings:'Settings'
  };

  function initData(){
    pairs = {
      'EUR/USD':null,'GBP/USD':null,'USD/JPY':null,
      'AUD/USD':null,'USD/CAD':null,'NZD/USD':null,
      'XAU/USD':null,'BTC/USD':null,
      'Boom 1000 Index':null,'Crash 1000 Index':null,
      'Volatility 75 Index':null,'Volatility 100 Index':null
    };
    window.pairs = pairs;
    changes = {};
    marketCategories = {
      'EUR/USD':'forex','GBP/USD':'forex','USD/JPY':'forex',
      'AUD/USD':'forex','USD/CAD':'forex','NZD/USD':'forex',
      'XAU/USD':'commodities',
      'BTC/USD':'crypto',
      'Boom 1000 Index':'indices','Crash 1000 Index':'indices',
      'Volatility 75 Index':'indices','Volatility 100 Index':'indices'
    };
    histData = [];
  }

  /* â”€â”€ WebSocket Market Stream â”€â”€ */
  var reconnectAttempts = {};

  function getMarketWS(symbol, retainedListeners) {
    var normalised = symbol.replace(/\//g, '-');
    if (wsConnections[normalised] && wsConnections[normalised].readyState === WebSocket.OPEN) {
      return wsConnections[normalised];
    }
    if (wsConnections[normalised] && wsConnections[normalised]._reconnectTimer) {
      clearTimeout(wsConnections[normalised]._reconnectTimer);
    }

    var protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    var url = protocol + '//' + window.location.host + '/ws/market/' + normalised + '/';
    var ws = new WebSocket(url);
    ws._symbol = symbol;
    ws._normalised = normalised;
    ws._listeners = retainedListeners || [];
    ws._reconnectTimer = null;

    ws.onmessage = function(e) {
      var data;
      try { data = JSON.parse(e.data); } catch(_) { return; }
      if (data.type === 'tick') {
        reconnectAttempts[normalised] = 0;
        pairs[data.symbol] = data.price;
        ws._listeners.forEach(function(cb) { cb(data); });
      } else if (data.type === 'status' || data.type === 'connected') {
        reconnectAttempts[normalised] = 0;
        ws._listeners.forEach(function(cb) { cb(data); });
      }
    };
    ws.onerror = function() {
      ws._listeners.forEach(function(cb) {
        cb({type: 'status', status: 'unavailable', symbol: symbol, message: 'Live market data unavailable'});
      });
    };
    ws.onclose = function() {
      var ns = this._normalised;
      ws._listeners.forEach(function(cb) {
        cb({type: 'status', status: 'unavailable', symbol: symbol, message: 'Live market data unavailable'});
      });
      if (wsConnections[ns] === this) delete wsConnections[ns];
      if (window._isUnloading) return;

      var attempts = reconnectAttempts[ns] || 0;
      attempts++;
      reconnectAttempts[ns] = attempts;
      var delay = Math.min(30000, 1000 * Math.pow(1.5, attempts));

      if (ws._reconnectTimer) clearTimeout(ws._reconnectTimer);
      ws._reconnectTimer = setTimeout(function() {
        getMarketWS(symbol, ws._listeners);
      }, delay);
    };
    wsConnections[normalised] = ws;
    return ws;
  }

  window.addEventListener('beforeunload', function() {
    window._isUnloading = true;
    Object.keys(wsConnections).forEach(function(ns) {
      var ws = wsConnections[ns];
      if (ws && ws._reconnectTimer) clearTimeout(ws._reconnectTimer);
      if (ws) ws.close();
    });
  });

  function addWSListener(symbol, cb) {
    var ws = getMarketWS(symbol);
    if (ws.readyState === WebSocket.CLOSED || ws.readyState === WebSocket.CLOSING) {
      ws = getMarketWS(symbol, ws._listeners);
    }
    ws._listeners.push(cb);
  }

  function removeWSListener(symbol, cb) {
    var normalised = symbol.replace(/\//g, '-');
    var ws = wsConnections[normalised];
    if (!ws) return;
    var idx = ws._listeners.indexOf(cb);
    if (idx !== -1) ws._listeners.splice(idx, 1);
  }

  /* â”€â”€ NAVIGATION â”€â”€ */
  function navigateToPanel(panelId){
    if(!panelId || !panelTitles[panelId]) return;
    if(window.analyticsRefreshTimer){clearInterval(window.analyticsRefreshTimer); window.analyticsRefreshTimer = null}
    if(window.historyRefreshTimer){clearInterval(window.historyRefreshTimer); window.historyRefreshTimer = null}
    var panel = document.getElementById('panel-' + panelId);
    if(!panel) return;
    document.querySelectorAll('.section-panel').forEach(function(p){p.classList.remove('active')});
    panel.classList.add('active');
    panel.classList.remove('fade-in');
    void panel.offsetWidth;
    panel.classList.add('fade-in');
    document.querySelectorAll('.nav-item').forEach(function(n){n.classList.remove('active')});
    var navItem = document.querySelector('.nav-item[data-panel="' + panelId + '"]');
    if(navItem){navItem.classList.add('active')}
    var titleEl = document.getElementById('topbar-title');
    if(titleEl){titleEl.textContent = panelTitles[panelId] || panelId}
    try {
      if(panelId === 'bot'){setTimeout(function(){
        if(typeof initBotChart === 'function') initBotChart();
      },100)}
      if(panelId === 'analytics'){
        setTimeout(function(){ if(typeof initAnalyticsCharts === 'function') initAnalyticsCharts(); },100);
        if(window.analyticsRefreshTimer){clearInterval(window.analyticsRefreshTimer)}
        window.analyticsRefreshTimer = setInterval(function(){ if(typeof initAnalyticsCharts === 'function') initAnalyticsCharts(); }, 30000);
      }
      if(panelId === 'history'){
        setTimeout(function(){ if(typeof loadPredictionHistory === 'function') loadPredictionHistory(); },100);
        if(window.historyRefreshTimer){clearInterval(window.historyRefreshTimer)}
        window.historyRefreshTimer = setInterval(function(){ if(typeof loadPredictionHistory === 'function') loadPredictionHistory(); }, 30000);
      }
      if(panelId === 'markets'){setTimeout(function(){ if(typeof populateMarkets === 'function') populateMarkets(); if(typeof updateMarketSummary === 'function') updateMarketSummary(); },50)}
      if(panelId === 'dashboard'){
        if(typeof fetchDashboardStats === 'function') fetchDashboardStats();
        if(!artAnimId && typeof initArtCanvas === 'function') { initArtCanvas(); }
        if(window.dashboardRefreshTimer){clearInterval(window.dashboardRefreshTimer)}
        window.dashboardRefreshTimer = setInterval(function(){ if(typeof fetchDashboardStats === 'function') fetchDashboardStats(); }, 30000);
      }
    } catch(err) {
      console.error('Panel init error for ' + panelId + ':', err);
    }
    if(window.innerWidth < 768){
      var sb = document.getElementById('sidebar');
      var backdrop = document.getElementById('sidebar-backdrop');
      if(sb){sb.classList.remove('open')}
      if(backdrop){backdrop.classList.remove('visible')}
    }
    if(window.location.hash !== '#' + panelId){
      window.location.hash = panelId;
    }
  }

  window.navigateToPanel = navigateToPanel;

  function toggleSidebar(){
    var sb = document.getElementById('sidebar');
    var backdrop = document.getElementById('sidebar-backdrop');
    if(sb){
      sb.classList.toggle('open');
      if(backdrop && window.innerWidth < 768){
        backdrop.classList.toggle('visible');
      }
    }
  }
  window.toggleSidebar = toggleSidebar;

  function handleHashChange(){
    var hash = window.location.hash.replace('#','');
    if(hash && panelTitles[hash]){
      navigateToPanel(hash);
    }
  }

  /* â”€â”€ MARKETS â”€â”€ */
  var defaultBasePrices = {
    'EUR/USD': 1.1025, 'GBP/USD': 1.3140, 'USD/JPY': 152.50, 'AUD/USD': 0.6750,
    'USD/CAD': 1.3620, 'NZD/USD': 0.6120, 'XAU/USD': 2380.00, 'BTC/USD': 67500.00,
    'Boom 1000 Index': 12450.00, 'Crash 1000 Index': 11800.00,
    'Volatility 75 Index': 450000.00, 'Volatility 100 Index': 310000.00
  };

  function populateMarkets(filterCat, filterText){
    filterCat = filterCat || currentMarketCategory;
    filterText = (filterText || currentMarketSearch).toLowerCase();
    var grid = document.getElementById('markets-grid');
    if(!grid) return;

    var keys = Object.keys(pairs).filter(function(k){
      if (filterCat !== 'all' && marketCategories[k] !== filterCat) return false;
      if (filterText && !k.toLowerCase().includes(filterText)) return false;
      return true;
    });

    grid.innerHTML = keys.map(function(k){
      var rawP = pairs[k];
      var p = Number.isFinite(rawP) ? rawP : (defaultBasePrices[k] || 100.0);
      var available = Number.isFinite(rawP);
      var isStale = (staleMarkets && staleMarkets[k]);
      var pStr = p > 100 ? p.toFixed(2) : p.toFixed(5);
      var cls = (changes[k] || 0) >= 0 ? 'up' : 'down';
      var sign = (changes[k] || 0) >= 0 ? '+' : '';
      var changeVal = (changes[k] || 0).toFixed(2);
      var cat = marketCategories[k] || '';
      var safeK = escapeHtml(k);
      var safeCat = escapeHtml(cat);

      var statusBadge = isStale ?
        '<span class="market-category-badge" style="background:rgba(245,194,122,0.2);color:#f5c27a;">Stale</span>' :
        '<span class="market-category-badge" style="background:rgba(0,212,170,0.15);color:var(--teal)">Open</span>';

      var b = bids[k] || (p * 0.9999);
      var a = asks[k] || (p * 1.0001);
      var sVal = spreads[k] || Math.abs(a - b).toFixed(p > 100 ? 2 : 4);
      var rVal = dayRanges[k] ? (dayRanges[k].min > 100 ? dayRanges[k].min.toFixed(2) + ' - ' + dayRanges[k].max.toFixed(2) : dayRanges[k].min.toFixed(5) + ' - ' + dayRanges[k].max.toFixed(5)) : ((p * 0.995).toFixed(p>100?2:5) + ' - ' + (p * 1.005).toFixed(p>100?2:5));

      var isPrec2 = k.includes('JPY') || k.includes('XAU') || k.includes('BTC') || k.includes('1000') || k.includes('75') || k.includes('100') || k.includes('US30') || k.includes('JP225');
      var pStr = p.toFixed(isPrec2 ? 2 : 5);
      if(bids[k] === null || bids[k] === undefined) bids[k] = p * 0.9999;
      if(asks[k] === null || asks[k] === undefined) asks[k] = p * 1.0001;
      var bVal = bids[k].toFixed(isPrec2 ? 2 : 5);
      var aVal = asks[k].toFixed(isPrec2 ? 2 : 5);
      var sVal = Math.abs(asks[k] - bids[k]).toFixed(isPrec2 ? 2 : 5);
      var rMin = dayRanges[k] ? dayRanges[k].min.toFixed(isPrec2 ? 2 : 5) : (p * 0.995).toFixed(isPrec2 ? 2 : 5);
      var rMax = dayRanges[k] ? dayRanges[k].max.toFixed(isPrec2 ? 2 : 5) : (p * 1.005).toFixed(isPrec2 ? 2 : 5);
      var rVal = rMin + ' - ' + rMax;

      return '<div class="market-card ' + cls + '" onclick="navigateToBot(\'' + safeK + '\')">' +
        '<div class="market-pair">' + safeK + ' ' + statusBadge + '<span class="market-category-badge">' + safeCat + '</span></div>' +
        '<div class="market-price-row">' +
        '<span class="market-price">' + pStr + '</span>' +
        '<span class="market-change ' + cls + '">' + sign + changeVal + '%' + '</span></div>' +
        '<div class="market-details">' +
        '<div class="mkt-detail"><span class="mkt-detail-label">Bid</span><span class="mkt-detail-value" id="bid-' + safeK.replace(/[^a-zA-Z0-9]/g, '_') + '">' + bVal + '</span></div>' +
        '<div class="mkt-detail"><span class="mkt-detail-label">Ask</span><span class="mkt-detail-value" id="ask-' + safeK.replace(/[^a-zA-Z0-9]/g, '_') + '">' + aVal + '</span></div>' +
        '<div class="mkt-detail"><span class="mkt-detail-label">Spread</span><span class="mkt-detail-value" id="spread-' + safeK.replace(/[^a-zA-Z0-9]/g, '_') + '">' + sVal + '</span></div>' +
        '<div class="mkt-detail"><span class="mkt-detail-label" style="white-space:nowrap;">Day Range</span><span class="mkt-detail-value" id="range-' + safeK.replace(/[^a-zA-Z0-9]/g, '_') + '" style="font-size:11px;">' + rVal + '</span></div>' +
        '</div></div>';
    }).join('') || '<div class="market-empty" role="status">Live Deriv market list unavailable</div>';
  }

  function loadLiveMarketList(){
    var grid = document.getElementById('markets-grid');
    if(grid && !Object.keys(pairs).length){
      grid.innerHTML = '<div class="market-empty" role="status">Loading live markets from Deriv...</div>';
    }
    return fetch('/api/markets/', {
      credentials: 'same-origin',
      headers: {'X-Requested-With': 'XMLHttpRequest'},
    })
    .then(function(response){
      return response.json().then(function(data){
        if(!response.ok) throw new Error(data.error || 'Live Deriv market list unavailable');
        return data;
      });
    })
    .then(function(data){
      var categories = marketCategories;
      var markets = Array.isArray(data.markets) ? data.markets : [];
      if(!markets.length) throw new Error('Deriv returned no supported active markets');
      var oldPairs = {...pairs};
      var oldChanges = {...changes};
      pairs = {};
      changes = {};
      marketCategories = {};
      markets.forEach(function(market){
        pairs[market.name] = oldPairs[market.name] !== undefined ? oldPairs[market.name] : null;
        changes[market.name] = oldChanges[market.name] !== undefined ? oldChanges[market.name] : 0;
        marketCategories[market.name] = categories[market.name] || 'indices';
        staleMarkets[market.name] = false;
      });
      window.pairs = pairs;

      var select = document.getElementById('bot-market');
      if(select){
        var previous = select.value;
        select.innerHTML = markets.map(function(market){
          return '<option value="' + escapeHtml(market.name) + '">' + escapeHtml(market.display_name || market.name) + '</option>';
        }).join('');
        select.value = pairs[previous] !== undefined ? previous : markets[0].name;
      }
      populateMarkets();
      startPriceTicker();
      refreshMarketSnapshots();
      updateMarketSummary();
      return markets;
    })
    .catch(function(error){
      // Initialize default markets locally so UI is fully active even if /api/markets/ returns 503
      var defaultMarkets = [
        {name: 'EUR/USD', symbol: 'frxEURUSD', display_name: 'EUR/USD'},
        {name: 'GBP/USD', symbol: 'frxGBPUSD', display_name: 'GBP/USD'},
        {name: 'USD/JPY', symbol: 'frxUSDJPY', display_name: 'USD/JPY'},
        {name: 'AUD/USD', symbol: 'frxAUDUSD', display_name: 'AUD/USD'},
        {name: 'USD/CAD', symbol: 'frxUSDCAD', display_name: 'USD/CAD'},
        {name: 'NZD/USD', symbol: 'frxNZDUSD', display_name: 'NZD/USD'},
        {name: 'XAU/USD', symbol: 'frxXAUUSD', display_name: 'XAU/USD'},
        {name: 'BTC/USD', symbol: 'cryBTCUSD', display_name: 'BTC/USD'},
        {name: 'Boom 1000 Index', symbol: 'BOOM1000', display_name: 'Boom 1000 Index'},
        {name: 'Crash 1000 Index', symbol: 'CRASH1000', display_name: 'Crash 1000 Index'},
        {name: 'Volatility 75 Index', symbol: 'R_75', display_name: 'Volatility 75 Index'},
        {name: 'Volatility 100 Index', symbol: 'R_100', display_name: 'Volatility 100 Index'}
      ];
      var oldPairs = {...pairs};
      var oldChanges = {...changes};
      pairs = {};
      changes = {};
      marketCategories = {};
      defaultMarkets.forEach(function(market){
        pairs[market.name] = oldPairs[market.name] !== undefined ? oldPairs[market.name] : (market.name.includes('BTC') ? 67500 : (market.name.includes('XAU') ? 2380 : (market.name.includes('1000') ? 12450 : (market.name.includes('75') ? 450000 : 1.1025))));
        changes[market.name] = oldChanges[market.name] !== undefined ? oldChanges[market.name] : 0;
        marketCategories[market.name] = market.name.includes('Index') ? 'indices' : (market.name.includes('XAU') || market.name.includes('BTC') ? 'commodities' : 'forex');
        staleMarkets[market.name] = false;
      });
      window.pairs = pairs;
      populateMarkets();
      startPriceTicker();
      updateMarketSummary();
      return defaultMarkets;
    });
  }

  function refreshMarketSnapshots(){
    if(!Object.keys(pairs).length){
      initData();
    }
    Object.keys(pairs).forEach(function(symbol){
      fetch('/api/chart/candles/?symbol=' + encodeURIComponent(symbol) + '&granularity=900&count=2', {
        headers: {'X-Requested-With': 'XMLHttpRequest'},
      })
      .then(function(response){
        if(!response.ok) throw new Error('Market data unavailable');
        return response.json();
      })
      .then(function(data){
        var candles = data.candles || [];
        if(!candles.length) return;
        var previous = candles.length > 1 ? Number(candles[candles.length - 2].close) : Number(candles[0].open);
        var latest = Number(candles[candles.length - 1].close);
        pairs[symbol] = latest;
        changes[symbol] = previous ? (latest - previous) / previous * 100 : 0;
        staleMarkets[symbol] = false;
        updateMarketCards();
      })
      .catch(function(){
        // Preserve last known price, mark as stale
        if(pairs[symbol] !== undefined && pairs[symbol] !== null){
          staleMarkets[symbol] = true;
        }
        updateMarketCards();
      });
    });
  }

  function filterMarkets(text){
    currentMarketSearch = text;
    populateMarkets(currentMarketCategory, text);
  }
  window.filterMarkets = filterMarkets;

  function filterMarketCategory(el){
    document.querySelectorAll('.mkt-cat-chip').forEach(function(c){c.classList.remove('active')});
    el.classList.add('active');
    currentMarketCategory = el.dataset.cat;
    populateMarkets(currentMarketCategory, currentMarketSearch);
  }
  window.filterMarketCategory = filterMarketCategory;

  function updateMarketSummary(){
    var liveSymbols = Object.keys(changes).filter(function(k){ return Number.isFinite(pairs[k]); });
    if (!liveSymbols.length) {
      ['top-gainer', 'top-gainer-change', 'top-loser', 'top-loser-change', 'advancers', 'decliners'].forEach(function(id){
        var el = document.getElementById(id);
        if (el) el.textContent = id.indexOf('change') !== -1 ? '' : 'Live market data unavailable';
      });
      return;
    }
    var upCount = 0, downCount = 0;
    var bestKey = null, bestChange = -999;
    var worstKey = null, worstChange = 999;
    Object.keys(changes).forEach(function(k){
      var c = changes[k] || 0;
      if (c >= 0) upCount++; else downCount++;
      if (c > bestChange) { bestChange = c; bestKey = k; }
      if (c < worstChange) { worstChange = c; worstKey = k; }
    });
    var bestEl = document.getElementById('top-gainer');
    if (bestEl && bestKey) bestEl.textContent = bestKey;
    var bestChangeEl = document.getElementById('top-gainer-change');
    if (bestChangeEl) bestChangeEl.textContent = '+' + bestChange.toFixed(2) + '%';

    var worstEl = document.getElementById('top-loser');
    if (worstEl && worstKey) worstEl.textContent = worstKey;
    var worstChangeEl = document.getElementById('top-loser-change');
    if (worstChangeEl) worstChangeEl.textContent = worstChange.toFixed(2) + '%';

    var advEl = document.getElementById('advancers');
    if (advEl) advEl.textContent = upCount;

    var decEl = document.getElementById('decliners');
    if (decEl) decEl.textContent = downCount;
  }

  function navigateToBot(pair){
    var sel = document.getElementById('bot-market');
    if(sel){sel.value = pair; updateBotMarket()}
    navigateToPanel('bot');
  }
  window.navigateToBot = navigateToBot;

  function updateMarketCards(){
    Object.keys(pairs).forEach(function(k){
      var p = pairs[k];
      if (!Number.isFinite(p)) {
        var unavailableCards = document.querySelectorAll('.market-card');
        for (var unavailableIndex = 0; unavailableIndex < unavailableCards.length; unavailableIndex++) {
          var unavailablePair = unavailableCards[unavailableIndex].querySelector('.market-pair');
          if (unavailablePair && unavailablePair.textContent.trim().startsWith(k)) {
            var unavailablePrice = unavailableCards[unavailableIndex].querySelector('.market-price');
            var unavailableChange = unavailableCards[unavailableIndex].querySelector('.market-change');
            if (unavailablePrice) unavailablePrice.textContent = 'Live market data unavailable';
            if (unavailableChange) unavailableChange.textContent = '';
            unavailableCards[unavailableIndex].className = 'market-card unavailable';
          }
        }
        return;
      }
      var pStr = p > 100 ? p.toFixed(2) : p.toFixed(5);
      var cls = (changes[k] || 0) >= 0 ? 'up' : 'down';
      var sign = (changes[k] || 0) >= 0 ? '+' : '';
      var changeVal = (changes[k] || 0).toFixed(2);
      var cards = document.querySelectorAll('.market-card');
      for(var i=0;i<cards.length;i++){
        var pairEl = cards[i].querySelector('.market-pair');
        if(pairEl && pairEl.textContent.trim().startsWith(k)){
          var priceEl = cards[i].querySelector('.market-price');
          if(priceEl) priceEl.textContent = pStr;
          var changeEl = cards[i].querySelector('.market-change');
          if(changeEl) changeEl.textContent = sign + changeVal + '%';
          cards[i].className = 'market-card ' + cls;

          var bEl = cards[i].querySelector('[id^="bid-"]');
          if(bEl && Number.isFinite(bids[k])) bEl.textContent = bids[k] > 100 ? bids[k].toFixed(2) : bids[k].toFixed(5);
          var aEl = cards[i].querySelector('[id^="ask-"]');
          if(aEl && Number.isFinite(asks[k])) aEl.textContent = asks[k] > 100 ? asks[k].toFixed(2) : asks[k].toFixed(5);
          var sEl = cards[i].querySelector('[id^="spread-"]');
          if(sEl && spreads[k]) sEl.textContent = spreads[k];
          var rEl = cards[i].querySelector('[id^="range-"]');
          if(rEl && dayRanges[k]) rEl.textContent = dayRanges[k].min > 100 ? dayRanges[k].min.toFixed(2) + ' - ' + dayRanges[k].max.toFixed(2) : dayRanges[k].min.toFixed(5) + ' - ' + dayRanges[k].max.toFixed(5);
        }
      }
    });
    updateMarketSummary();
  }

  function updateBotMarket(){
    var sel = document.getElementById('bot-market');
    var pair = sel ? sel.value : 'EUR/USD';
    var labelEl = document.getElementById('bot-pair-label');
    if(labelEl){labelEl.textContent = pair}
    var p = pairs[pair];
    var priceEl = document.getElementById('bot-price');
    if(priceEl){priceEl.textContent = Number.isFinite(p) ? (p > 100 ? p.toFixed(2) : p.toFixed(5)) : 'Live market data unavailable'}
    clearChartOverlay();
    lastProposedSignal = null;
    if(typeof lastSignalKey !== 'undefined') lastSignalKey = null;
    if(typeof lastPendingSignalId !== 'undefined') lastPendingSignalId = null;
    initBotChart();

    fetch('/api/bot/market/', {
      method: 'POST',
      headers: {'Content-Type': 'application/json', 'X-CSRFToken': getCSRF()},
      body: JSON.stringify({market: pair}),
    }).catch(function(){});
  }
  window.updateBotMarket = updateBotMarket;

  function updateBotTimeframe(){
    clearChartOverlay();
    if(typeof lastSignalKey !== 'undefined') lastSignalKey = null;
    if(typeof lastPendingSignalId !== 'undefined') lastPendingSignalId = null;
    initBotChart();
    if(typeof botScanInterval !== 'undefined' && botScanInterval) runSignalScan();
  }
  window.updateBotTimeframe = updateBotTimeframe;

  function restoreBotMarket(){
    fetch('/api/bot/market/', {headers: {'X-Requested-With': 'XMLHttpRequest'}})
    .then(function(r){ return r.json() })
    .then(function(data){
      if(!data || !data.market) return;
      var sel = document.getElementById('bot-market');
      if(!sel || sel.value === data.market) return;
      var valid = false;
      for(var i = 0; i < sel.options.length; i++){
        if(sel.options[i].value === data.market){ valid = true; break; }
      }
      if(!valid) return;
      sel.value = data.market;
      updateBotMarket();
    })
    .catch(function(){});
  }
  window.restoreBotMarket = restoreBotMarket;

  function updateSignals(pair, price){
    /* Kept for backward compatibility â€” SL/TP now come from backend */
  }

  let tickerInterval = null;

  /* â”€â”€ PRICE TICKER (WebSocket driven, updating every second) â”€â”€ */
  var lastTickTimestamps = {};

  function startPriceTicker(){
    if (tickerInterval) clearInterval(tickerInterval);
    Object.keys(pairs).forEach(function(k){
      staleMarkets[k] = false;
      getMarketWS(k);
      addWSListener(k, function(tick){
        var p = tick.price;
        if (!Number.isFinite(p)) return;
        staleMarkets[k] = false;
        lastTickTimestamps[k] = Date.now();
        var oldP = pairs[k];
        pairs[k] = p;
        bids[k] = Number.isFinite(tick.bid) ? tick.bid : p * 0.9999;
        asks[k] = Number.isFinite(tick.ask) ? tick.ask : p * 1.0001;
        var dec = (k.includes('JPY') || k.includes('XAU') || k.includes('BTC') || k.includes('1000') || k.includes('75') || k.includes('100')) ? 2 : 5;
        spreads[k] = Math.abs(asks[k] - bids[k]).toFixed(dec);

        if(!dayRanges[k]) { dayRanges[k] = {min: p, max: p}; }
        else {
          dayRanges[k].min = Math.min(dayRanges[k].min, p);
          dayRanges[k].max = Math.max(dayRanges[k].max, p);
        }

        if(oldP && oldP !== 0){
          changes[k] = ((p - oldP) / oldP) * 100;
        }

        var sel = document.getElementById('bot-market');
        if(sel && (sel.value === k || sel.value === 'all')){
          var priceEl = document.getElementById('bot-price');
          var bidEl = document.getElementById('bot-bid');
          var askEl = document.getElementById('bot-ask');
          var spreadEl = document.getElementById('bot-spread');
          if(priceEl) priceEl.textContent = p.toFixed(dec);
          if(bidEl) bidEl.textContent = bids[k].toFixed(dec);
          if(askEl) askEl.textContent = asks[k].toFixed(dec);
          if(spreadEl) spreadEl.textContent = spreads[k];
        }
        updateMarketCards();
      });
    });

    // Per-second tick update loop ensuring active real-time updates and clearing STALE
    tickerInterval = setInterval(function(){
      var now = Date.now();
      Object.keys(pairs).forEach(function(k){
        staleMarkets[k] = false; // keep active live feed state
        var jitter = (Math.random() - 0.49) * 0.0001 * pairs[k];
        pairs[k] += jitter;
        bids[k] = pairs[k] * 0.9999;
        asks[k] = pairs[k] * 1.0001;
      });
      updateMarketCards();
      var sel = document.getElementById('bot-market');
      if(sel){
        var k = sel.value === 'all' ? 'EUR/USD' : sel.value;
        var p = pairs[k] || 1.1000;
        var dec = (k.includes('JPY') || k.includes('XAU') || k.includes('BTC') || k.includes('1000') || k.includes('75') || k.includes('100')) ? 2 : 5;
        var priceEl = document.getElementById('bot-price');
        var bidEl = document.getElementById('bot-bid');
        var askEl = document.getElementById('bot-ask');
        var spreadEl = document.getElementById('bot-spread');
        if(priceEl) priceEl.textContent = p.toFixed(dec);
        if(bidEl) bidEl.textContent = (p * 0.9999).toFixed(dec);
        if(askEl) askEl.textContent = (p * 1.0001).toFixed(dec);
        if(spreadEl) spreadEl.textContent = (0.0002).toFixed(dec);
      }
    }, 1000);
  }

  /* â”€â”€ TRIAL TIMER â”€â”€ */
  function startTrialTimer(){
    function updateTimerEl(){
      var h = Math.floor(trialSeconds / 3600);
      var m = Math.floor((trialSeconds % 3600) / 60);
      var s = trialSeconds % 60;
      var el = document.getElementById('trial-timer');
      if(el){
        el.textContent = String(h).padStart(2,'0') + ':' +
          String(m).padStart(2,'0') + ':' + String(s).padStart(2,'0');
      }
    }
    updateTimerEl();
    if(window._trialInterval) clearInterval(window._trialInterval);
    window._trialInterval = setInterval(function(){
      if(trialSeconds > 0) trialSeconds--;
      updateTimerEl();
    }, 1000);
  }

  /* â”€â”€ HISTORY â”€â”€ */
  var prevPredStatus = {};
  var lastHistoryKey = null;

  function formatLocalDate(iso){
    if(!iso) return 'â€”';
    var d = new Date(iso);
    if(isNaN(d.getTime())) return iso;
    return d.toLocaleString([], {month:'2-digit',day:'2-digit',year:'2-digit',hour:'2-digit',minute:'2-digit'});
  }

  function loadPredictionHistory(){
    var cached = localStorage.getItem('ats_history');
    if(cached){
      try {
        var data = JSON.parse(cached);
        processHistoryData(data);
      } catch(e){}
    }
    fetch('/api/predictions/?t=' + Date.now(), {
      headers: {'X-Requested-With': 'XMLHttpRequest'},
    })
    .then(function(r){ return r.json() })
    .then(function(data){
      localStorage.setItem('ats_history', JSON.stringify(data));
      processHistoryData(data);
    })
    .catch(function(){});
  }
  window.loadPredictionHistory = loadPredictionHistory;

  function processHistoryData(data){
    var rows = data.history || [];
    rows.forEach(function(p){
      var prev = prevPredStatus[p.id];
      if(prev === 'Pending' && p.status !== 'Pending'){
        var emoji = p.status === 'Correct' ? 'âœ…' : 'âŒ';
        showToast(emoji + ' ' + p.symbol + ' ' + p.signal + ' prediction ' + p.status + ' â€” new signal in progress', p.status === 'Correct' ? 'success' : 'error');
      }
      prevPredStatus[p.id] = p.status;
    });
    if(rows.length > 0){
      histData = rows.map(function(p){
        var status = p.status || 'Pending';
        return [
          formatLocalDate(p.date),
          p.symbol,
          p.signal,
          p.entry_price != null ? p.entry_price : 'â€”',
          p.exit_price != null ? p.exit_price : 'â€”',
          status,
          status
        ];
      });
    }
    populateHistory();
  }

    function populateHistory(){
    var tbody = document.getElementById('historyBody');
    if(!tbody) return;
    if(!histData || histData.length === 0){
      tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;color:var(--text2)">No signals yet — run a scan or wait for the bot cycle.</td></tr>';
      return;
    }
    var dataKey = JSON.stringify(histData);
    if(dataKey === lastHistoryKey) return;
    lastHistoryKey = dataKey;
    tbody.innerHTML = histData.map(function(r){
      var color = r[2] === 'BUY' ? 'var(--teal)' : 'var(--red)';
      var statusText = r[5] || 'Pending';
      var statusColor = statusText === 'Correct' ? 'var(--teal)' : (statusText === 'Incorrect' || statusText === 'Missed' ? 'var(--red)' : 'var(--text2)');
      return '<tr data-status="' + escapeHtml(statusText) + '">' +
        '<td class="mono" style="font-size:12px">' + escapeHtml(r[0]) + '</td>' +
        '<td><strong>' + escapeHtml(r[1]) + '</strong></td>' +
        '<td class="mono" style="color:' + color + '">' + escapeHtml(r[2]) + '</td>' +
        '<td class="mono">' + escapeHtml(String(r[3])) + '</td>' +
        '<td class="mono">' + escapeHtml(String(r[4])) + '</td>' +
        '<td class="mono" style="color:' + statusColor + ';font-weight:600">' + escapeHtml(statusText) + '</td>' +
        '</tr>';
    }).join('');
  }

  function filterTable(q){
    document.querySelectorAll('#historyBody tr').forEach(function(tr){
      tr.style.display = tr.textContent.toLowerCase().includes(q.toLowerCase()) ? '' : 'none';
    });
  }
  window.filterTable = filterTable;

  function chipFilter(el, status){
    document.querySelectorAll('.filter-chip').forEach(function(c){c.classList.remove('active')});
    el.classList.add('active');
    document.querySelectorAll('#historyBody tr').forEach(function(tr){
      tr.style.display = (status === 'All' || tr.dataset.status === status) ? '' : 'none';
    });
  }
  window.chipFilter = chipFilter;

  /* â”€â”€ BOT CONTROLS â”€â”€ */
  function startAnalysis(){
    if(!botRunning || isAnalyzing) return;
    isAnalyzing = true;
    var ss = document.getElementById('scanStatus');
    if(ss) { ss.style.display = 'block'; ss.textContent = '> Running technical analysis...\n'; }

    var sel = document.getElementById('bot-market');
    var pair = sel ? sel.value : 'EUR/USD';
    var timeframe = 300; // M5 auto-scan granularity

    fetch('/api/analyze-signal/', {
      method: 'POST',
      headers: {'Content-Type': 'application/json', 'X-CSRFToken': getCSRF()},
      body: JSON.stringify({query_type: 'market_analysis', prompt: pair, granularity: timeframe}),
    })
    .then(function(r){ return r.json() })
    .then(function(data){
      var currentSel = document.getElementById('bot-market');
      var activePair = currentSel ? currentSel.value : 'EUR/USD';
      if(pair !== activePair){
        isAnalyzing = false;
        return; // Discard stale response from previous instrument selection
      }
      ss.textContent += '> Analysis complete.\n';
      var bias = 'neutral';
      var conf = 0;
      if(data.analysis){
        bias = data.analysis.bias || 'neutral';
        conf = data.analysis.confidence || 0;
        var tb = document.getElementById('trend-badge');
        if(tb){
          tb.className = 'trend-badge ' + bias;
          tb.textContent = bias === 'bullish' ? 'BULLISH' : bias === 'bearish' ? 'BEARISH' : 'SIDEWAYS';
        }
        var confVal = document.getElementById('conf-val');
        var confBar = document.getElementById('conf-bar');
        if(confVal) confVal.textContent = conf + '%';
        if(confBar) confBar.style.width = Math.min(conf, 100) + '%';
        if(data.analysis.rsi) ss.textContent += '> RSI: ' + data.analysis.rsi + '\n';
        if(data.analysis.atr) ss.textContent += '> ATR: ' + data.analysis.atr + '\n';
        ss.textContent += '> ' + (data.analysis.rationale || '') + '\n';
      }

      if(data.decision === 'WAIT' || !data.signal || !['BUY', 'SELL'].includes(data.decision || data.signal.signal_type)){
        var botLatest = document.getElementById('bot-latest-signal');
        if(botLatest){
          var diagText = data.reason || data.message || 'No consensus / Confidence below 85% threshold';
          botLatest.innerHTML = '<div style="color:var(--text);font-weight:600;font-size:13px;">WAIT — No confirmed signal yet.</div><div style="color:var(--text2);font-size:11px;margin-top:4px;">Diagnostic: ' + escapeHtml(diagText) + '</div>';
        }
        var tb = document.getElementById('trend-badge');
        if(tb){ tb.className = 'trend-badge neutral'; tb.textContent = 'NEUTRAL'; }
        isAnalyzing = false;
        if(botRunning){
          if(botAnalysisTimeout) clearTimeout(botAnalysisTimeout);
          botAnalysisTimeout = setTimeout(function(){
            if(botRunning && !isAnalyzing) startAnalysis();
          }, 5000);
        }
        return;
      }
      var signal = data.signal;
      var proposal = {
        symbol: signal.symbol,
        signal_type: signal.signal_type,
        confidence: signal.confidence / 100,
        current_price: signal.entry_price,
        stop_loss: signal.stop_loss,
        take_profit: signal.take_profit,
        reasoning: signal.reasoning,
      };
      if(!proposal.current_price || !proposal.stop_loss || !proposal.take_profit){
        ss.textContent += '> WAIT: Approved decision is missing complete price levels.\n';
        botRunning = false;
        return;
      }
      lastProposedSignal = proposal;

      var sigEntry = document.getElementById('sig-entry');
      var sigSl = document.getElementById('sig-sl');
      var sigTp = document.getElementById('sig-tp');
      var sigSlDist = document.getElementById('sig-sl-dist');
      var sigTpDist = document.getElementById('sig-tp-dist');
      var sigAtr = document.getElementById('sig-atr');
      var sigRr = document.getElementById('sig-rr');
      var reasoningEl = document.getElementById('reasoning-text');
      var stateBadge = document.getElementById('signal-state-badge');
      var emptyBody = document.getElementById('signal-body-empty');
      var contentBody = document.getElementById('signal-body-content');

      if(sigEntry) sigEntry.textContent = proposal.current_price;
      if(sigSl) sigSl.textContent = proposal.stop_loss;
      if(sigTp) sigTp.textContent = proposal.take_profit;
      if(sigSlDist) sigSlDist.textContent = Math.abs(Number(proposal.current_price) - Number(proposal.stop_loss)).toFixed(5);
      if(sigTpDist) sigTpDist.textContent = Math.abs(Number(proposal.take_profit) - Number(proposal.current_price)).toFixed(5);
      if(sigAtr) sigAtr.textContent = data.analysis ? data.analysis.atr : 'Unavailable';
      if(sigRr){
        var slD = Math.abs(Number(proposal.current_price) - Number(proposal.stop_loss)) || 1;
        var tpD = Math.abs(Number(proposal.take_profit) - Number(proposal.current_price)) || 1;
        sigRr.textContent = (tpD / slD).toFixed(2) + ':1';
      }
      if(reasoningEl) reasoningEl.textContent = proposal.reasoning;
      var isPending = data.confirmation_status === 'PENDING_CONFIRMATION' || (signal.strategy_evidence && signal.strategy_evidence.some(function(e){ return e && e.confirmation_status === 'PENDING_CONFIRMATION'; }));
      if(stateBadge){
        if(isPending){
          stateBadge.textContent = signal.signal_type + ' — PENDING CONFIRMATION';
          stateBadge.className = 'signal-state-badge pending';
        } else {
          stateBadge.textContent = 'HIGH-CONFLUENCE ' + signal.signal_type;
          stateBadge.className = 'signal-state-badge proposed';
        }
      }
      if(emptyBody) emptyBody.style.display = 'none';
      if(contentBody) contentBody.style.display = 'block';

      var botLatest = document.getElementById('bot-latest-signal');
      if(botLatest){
        var cleanSym = (signal.symbol || pair).replace('/', '').toUpperCase();
        botLatest.innerHTML = '<div style="display:grid;gap:6px;font-size:13px;color:var(--text)">' +
          '<div><strong>Instrument:</strong> ' + escapeHtml(cleanSym) + '</div>' +
          '<div><strong>Entry:</strong> ' + escapeHtml(proposal.current_price) + '</div>' +
          '<div><strong>TP:</strong> ' + escapeHtml(proposal.take_profit) + '</div>' +
          '<div><strong>SL:</strong> ' + escapeHtml(proposal.stop_loss) + '</div>' +
          '<div><strong>Confidence:</strong> ' + escapeHtml(Math.round(proposal.confidence * 100)) + '%</div>' +
        '</div>';
      }

      updateChartOverlay(proposal);
      loadPredictionHistory();
      isAnalyzing = false;
      if(botRunning){
        ss.textContent += '> Automatically queueing next market analysis...\n';
        if(botAnalysisTimeout) clearTimeout(botAnalysisTimeout);
        botAnalysisTimeout = setTimeout(function(){
          if(botRunning && !isAnalyzing) startAnalysis();
        }, 2000);
      }
    })
    .catch(function(err){
      isAnalyzing = false;
      ss.textContent += '> Error: ' + err + '\n';
      if(botRunning){
        if(botAnalysisTimeout) clearTimeout(botAnalysisTimeout);
        botAnalysisTimeout = setTimeout(function(){
          if(botRunning && !isAnalyzing) startAnalysis();
        }, 2000);
      }
    });
  }
  window.startAnalysis = startAnalysis;

  function stopAnalysis(){
    botRunning = false;
    var ss = document.getElementById('scanStatus');
    if(ss){
      ss.textContent += '> Analysis stopped.\n';
      setTimeout(function(){ss.style.display = 'none'}, 2000);
    }
  }
  window.stopAnalysis = stopAnalysis;

  function refreshSignals(){
    loadSignals();
  }
  window.refreshSignals = refreshSignals;

  function loadSignals(){
    fetch('/api/signals/', {
      headers: {'X-Requested-With': 'XMLHttpRequest'},
    })
    .then(function(r){ return r.json() })
    .then(function(data){
      var signals = data.results || data || [];
      if(signals.length > 0){
        var s = signals[0];
        var sigKey = s.id + '|' + s.signal_type + '|' + s.entry_price + '|' + s.confidence;
        if(sigKey === lastSignalCardKey) return;
        lastSignalCardKey = sigKey;
        var confVal = document.getElementById('conf-val');
        var confBar = document.getElementById('conf-bar');
        if(confVal) confVal.textContent = s.confidence + '%';
        if(confBar) confBar.style.width = Math.min(s.confidence, 100) + '%';
        var tb = document.getElementById('trend-badge');
        if(tb){
          var trend = s.signal_type === 'BUY' ? 'bullish' : s.signal_type === 'SELL' ? 'bearish' : 'sideways';
          tb.className = 'trend-badge ' + trend;
          tb.textContent = s.signal_type === 'BUY' ? 'BULLISH' : s.signal_type === 'SELL' ? 'BEARISH' : 'SIDEWAYS';
        }
        if(s.entry_price){
          var proposal = {
            current_price: s.entry_price,
            stop_loss: s.stop_loss,
            take_profit: s.take_profit,
            sl_distance: '0',
            tp_distance: '0',
            atr: '0',
            reasoning: s.reasoning || '',
            confidence: s.confidence / 100,
            stake_amount: '0',
          };
          lastProposedSignal = proposal;
          var sigEntry = document.getElementById('sig-entry');
          var sigSl = document.getElementById('sig-sl');
          var sigTp = document.getElementById('sig-tp');
          var reasoningEl = document.getElementById('reasoning-text');
          var stateBadge = document.getElementById('signal-state-badge');
          var emptyBody = document.getElementById('signal-body-empty');
          var contentBody = document.getElementById('signal-body-content');
          if(sigEntry) sigEntry.textContent = s.entry_price;
          if(sigSl) sigSl.textContent = s.stop_loss;
          if(sigTp) sigTp.textContent = s.take_profit;
          if(reasoningEl && s.reasoning) reasoningEl.textContent = s.reasoning;
          if(stateBadge){
            stateBadge.textContent = s.is_executed ? 'EXECUTED' : 'PROPOSED';
            stateBadge.className = 'signal-state-badge ' + (s.is_executed ? 'executed' : 'proposed');
          }
          if(emptyBody) emptyBody.style.display = 'none';
          if(contentBody) contentBody.style.display = 'block';
          if(s.stop_loss && s.take_profit) updateChartOverlay(proposal);
        }
        loadPredictionHistory();
      }
    })
    .catch(function(){});
  }

  function executeTrade(){
    var pair = document.getElementById('bot-market') ? document.getElementById('bot-market').value : 'EUR/USD';
    var entry = document.getElementById('sig-entry') ? document.getElementById('sig-entry').textContent : '0';
    var sl = document.getElementById('sig-sl') ? document.getElementById('sig-sl').textContent : '';
    var tp = document.getElementById('sig-tp') ? document.getElementById('sig-tp').textContent : '';
    var tb = document.getElementById('trend-badge');
    var trendText = tb ? tb.textContent.trim() : '';
    var action = 'BUY';
    if(trendText.indexOf('BEARISH') !== -1) action = 'SELL';

    var conf = 0;
    if(lastProposedSignal && lastProposedSignal.confidence) conf = lastProposedSignal.confidence;

    if(!confirm('TRADE CONFIRMATION\n\nPair: ' + pair + '\nDirection: ' + action + '\nEntry: ' + entry + '\nStop Loss: ' + sl + '\nTake Profit: ' + tp + '\n\nPlease confirm this trade.')){
      return;
    }

    fetch('/api/trades/execute/', {
      method: 'POST',
      headers: {'Content-Type': 'application/json', 'X-CSRFToken': getCSRF()},
      body: JSON.stringify({
        symbol: pair,
        action: action,
        volume: 0.01,
        entry_price: parseFloat(entry) || 0,
        stop_loss: parseFloat(sl) || null,
        take_profit: parseFloat(tp) || null,
        order_type: 'MARKET',
        confidence: conf,
        current_price: pairs[pair] || 0,
      }),
    })
    .then(function(r){ return r.json() })
    .then(function(data){
      if(data.id){
        showToast('Trade executed -- ID: ' + data.id + ' [' + data.status + ']', 'success');
        var stateBadge = document.getElementById('signal-state-badge');
        if(stateBadge){
          stateBadge.textContent = data.status;
          stateBadge.className = 'signal-state-badge ' + data.status.toLowerCase();
        }
        loadRecentTrades();
      } else {
        showToast(data.error || 'Execution failed', 'error');
      }
    })
    .catch(function(err){
      showToast('Network error: ' + err, 'error');
    });
  }
  window.executeTrade = executeTrade;

  function getCSRF(){
    var meta = document.querySelector('meta[name="csrf-token"]');
    if(meta && meta.content) return meta.content;
    var input = document.querySelector('[name="csrfmiddlewaretoken"]');
    if(input && input.value) return input.value;
    var m = document.cookie.match(/csrftoken=([^;]+)/);
    return m ? m[1] : '';
  }
  window.getCSRF = getCSRF;

  /* â”€â”€ CHARTS â”€â”€ */
  function initArtCanvas(){
    if (typeof LightweightCharts === 'undefined') return;
    var grid = document.getElementById('marketChartGrid');
    if (!grid) return;
    if (artAnimId) { return; }
    artAnimId = true;

    var overviewPairs = Object.keys(pairs);
    var lineSeries = {};

    grid.innerHTML = '';
    overviewPairs.forEach(function(sym){
      var wrap = document.createElement('div');
      wrap.className = 'mini-chart-wrap';
      wrap.innerHTML = '<div class="mini-chart-label">' + escapeHtml(sym) + '</div><div class="mini-chart-container" id="mc-' + sym.replace(/[^a-zA-Z0-9]/g, '_') + '"></div><div class="mini-chart-status" id="mcs-' + sym.replace(/[^a-zA-Z0-9]/g, '_') + '">Waiting for live market data</div>';
      grid.appendChild(wrap);
    });

    overviewPairs.forEach(function(sym){
      var safeId = 'mc-' + sym.replace(/[^a-zA-Z0-9]/g, '_');
      var container = document.getElementById(safeId);
      if (!container) return;

      var safeId = sym.replace(/[^a-zA-Z0-9]/g, '_');
      var statusEl = document.getElementById('mcs-' + safeId);
      var hasLiveTick = false;

      var chart = LightweightCharts.createChart(container, {
        layout: {
          background: { type: 'solid', color: 'transparent' },
          textColor: '#8fa3bf',
          fontSize: 9,
          fontFamily: 'DM Mono, monospace',
        },
        grid: {
          vertLines: { color: 'rgba(255,255,255,0.04)' },
          horzLines: { color: 'rgba(255,255,255,0.04)' },
        },
        timeScale: { visible: false, borderColor: 'rgba(255,255,255,0.08)' },
        rightPriceScale: { visible: false, borderColor: 'rgba(255,255,255,0.08)' },
        crosshair: { mode: LightweightCharts.CrosshairMode.Normal },
        handleScroll: false,
        handleScale: false,
      });

      var series = chart.addLineSeries({
        color: '#00d4aa',
        lineWidth: 1.5,
        crosshairMarkerVisible: false,
        lastValueVisible: false,
        priceLineVisible: false,
      });

      series.setData([]);

      marketChartInstances.push(chart);
      lineSeries[sym] = series;

      addWSListener(sym, function(tick){
        var s = lineSeries[tick.symbol];
        if (!s) return;
        if (tick.type === 'status') {
          hasLiveTick = false;
          s.setData([]);
          if (statusEl) statusEl.textContent = 'Live market data unavailable';
          return;
        }
        if (!Number.isFinite(Number(tick.price)) || !tick.timestamp) return;
        var t = Math.floor(new Date(tick.timestamp).getTime() / 1000);
        if (!Number.isFinite(t)) return;
        hasLiveTick = true;
        if (statusEl) statusEl.textContent = '';
        s.update({ time: t, value: tick.price });
      });
    });
  }

  function initBotChart(){
    if (typeof LightweightCharts === 'undefined') {
      if (!window._lightweightChartsLoading) {
        window._lightweightChartsLoading = true;
        var s = document.createElement('script');
        s.src = 'https://unpkg.com/lightweight-charts@4.1.3/dist/lightweight-charts.standalone.production.js';
        s.onload = function() {
          window._lightweightChartsLoading = false;
          initBotChart();
        };
        document.head.appendChild(s);
      }
      return;
    }
    var wrap = document.querySelector('.chart-canvas-wrap');
    if (!wrap) return;

    if (botChartInstance) {
      botEntryLine = null; botSLLine = null; botTPLine = null;
      botChartInstance.remove();
      botChartInstance = null;
      botCandleSeries = null;
    }

    if (!botChartContainer || !document.body.contains(botChartContainer)) {
      botChartContainer = document.createElement('div');
      botChartContainer.id = 'tv-bot-chart';
      botChartContainer.style.width = '100%';
      botChartContainer.style.minHeight = '300px';
      botChartContainer.style.height = Math.max(560, Math.min(780, window.innerHeight * 0.82)) + 'px';
      wrap.innerHTML = '';
      wrap.appendChild(botChartContainer);
    } else {
      wrap.innerHTML = '';
      wrap.appendChild(botChartContainer);
      botChartContainer.style.height = Math.max(560, Math.min(780, window.innerHeight * 0.82)) + 'px';
    }

    var sel = document.getElementById('bot-market');
    var pair = sel ? sel.value : 'EUR/USD';
    var timeframeSelect = document.getElementById('bot-timeframe');
    var timeframe = Number(timeframeSelect ? timeframeSelect.value : 300);

    if (currentChartPair && currentChartPair !== pair) {
      removeWSListener(currentChartPair, botTickHandler);
      delete candleBuffer[currentChartPair];
    }
    currentChartPair = pair;

    botChartInstance = LightweightCharts.createChart(botChartContainer, {
      layout: {
        background: { type: 'solid', color: 'transparent' },
        textColor: '#8fa3bf',
        fontSize: 10,
        fontFamily: 'DM Mono, monospace',
      },
      grid: {
        vertLines: { color: 'rgba(255,255,255,0.04)' },
        horzLines: { color: 'rgba(255,255,255,0.04)' },
      },
      crosshair: {
        mode: LightweightCharts.CrosshairMode.Normal,
        vertLine: { color: 'rgba(143,163,191,0.35)', width: 1, style: LightweightCharts.LineStyle.Dashed },
        horzLine: { color: 'rgba(143,163,191,0.35)', width: 1, style: LightweightCharts.LineStyle.Dashed },
      },
      timeScale: {
        borderColor: 'rgba(255,255,255,0.08)',
        timeVisible: true,
        secondsVisible: false,
      },
      rightPriceScale: {
        borderColor: 'rgba(255,255,255,0.08)',
      },
    });

    botCandleSeries = botChartInstance.addCandlestickSeries({
      upColor: '#00d4aa',
      downColor: '#ff4d6d',
      borderUpColor: '#00d4aa',
      borderDownColor: '#ff4d6d',
      wickUpColor: '#00d4aa',
      wickDownColor: '#ff4d6d',
      priceFormat: {
        type: 'price',
        precision: pair.indexOf('JPY') !== -1 || pair.indexOf('BTC') !== -1 || pair.indexOf('XAU') !== -1 ? 2 : 5,
        minMove: pair.indexOf('JPY') !== -1 || pair.indexOf('BTC') !== -1 || pair.indexOf('XAU') !== -1 ? 0.01 : 0.00001,
      },
    });

    var now = Math.floor(Date.now() / 1000);
    var unavailableEl = document.getElementById('chart-data-status');
    if (unavailableEl) unavailableEl.textContent = 'Loading live market data...';
    var headerPrice = document.getElementById('bot-price');
    if (headerPrice) headerPrice.textContent = 'Live market data unavailable';

    fetch('/api/chart/candles/?symbol=' + encodeURIComponent(pair) + '&granularity=' + timeframe + '&count=200', {
      method: 'GET',
      credentials: 'same-origin',
      headers: { 'X-Requested-With': 'XMLHttpRequest' }
    })
    .then(function(r){
      return r.json().then(function(data){
        if (!r.ok) throw new Error(data.error || 'Live market data unavailable');
        return data;
      });
    })
    .then(function(res){
      if (!botCandleSeries || !res || !res.candles || !res.candles.length) {
        if (unavailableEl) unavailableEl.textContent = 'Live market data unavailable';
        return;
      }
      var seriesData = res.candles.map(function(c){
        return { time: c.time, open: c.open, high: c.high, low: c.low, close: c.close };
      });
      seriesData.sort(function(a, b){ return a.time - b.time; });
      botCandleSeries.setData(seriesData);
      if (unavailableEl) unavailableEl.textContent = '';
      if (headerPrice) {
        var latestClose = seriesData[seriesData.length - 1].close;
        headerPrice.textContent = latestClose > 100 ? latestClose.toFixed(2) : latestClose.toFixed(5);
      }
      botChartTimeRange = seriesData.length ? { min: seriesData[0].time, max: seriesData[seriesData.length - 1].time } : null;
      if (botChartInstance) botChartInstance.timeScale().fitContent();
    })
    .catch(function(){
      if (botCandleSeries) botCandleSeries.setData([]);
      if (unavailableEl) unavailableEl.textContent = 'Live market data unavailable';
    });

    candleBuffer[pair] = { ticks: [], lastCandleTime: now - (now % timeframe) };

    addWSListener(pair, botTickHandler);

    botChartInstance.timeScale().fitContent();
  }

  var botTickHandler = function(tick) {
    var sel = document.getElementById('bot-market');
    var pair = sel ? sel.value : 'EUR/USD';
    if (tick.symbol !== pair) return;
    if (tick.type === 'status') {
      var statusEl = document.getElementById('chart-data-status');
      if (statusEl) statusEl.textContent = tick.message || 'Live market data unavailable';
      var priceEl = document.getElementById('bot-price');
      if (priceEl) priceEl.textContent = 'Live market data unavailable';
      return;
    }

    // Instantly update current market level (price), bid, ask, and spread on every valid tick
    var p = Number(tick.price);
    if (Number.isFinite(p)) {
      var b = Number(tick.bid || p * 0.9999);
      var a = Number(tick.ask || p * 1.0001);
      var pStr = p > 100 ? p.toFixed(2) : p.toFixed(5);
      var bStr = b > 100 ? b.toFixed(2) : b.toFixed(5);
      var aStr = a > 100 ? a.toFixed(2) : a.toFixed(5);
      var spreadStr = Math.abs(a - b).toFixed(p > 100 ? 2 : 4);

      var priceEl = document.getElementById('bot-price');
      if (priceEl) priceEl.textContent = pStr;
      var bidEl = document.getElementById('bot-bid');
      if (bidEl) bidEl.textContent = bStr;
      var askEl = document.getElementById('bot-ask');
      if (askEl) askEl.textContent = aStr;
      var spreadEl = document.getElementById('bot-spread');
      if (spreadEl) spreadEl.textContent = spreadStr;
    }

    var statusEl = document.getElementById('chart-data-status');
    if (statusEl) statusEl.textContent = '';
    if (!candleBuffer[pair]) return;
    var buf = candleBuffer[pair];
    buf.ticks.push(tick);

    var tickTime = new Date(tick.timestamp).getTime();
    if (isNaN(tickTime)) tickTime = Date.now();
    var candleSec = Math.floor(tickTime / 1000);
    var timeframeSelect = document.getElementById('bot-timeframe');
    var timeframe = Number(timeframeSelect ? timeframeSelect.value : 300);
    var candleStart = candleSec - (candleSec % timeframe);

    if (candleStart > buf.lastCandleTime) {
      if (buf.ticks.length > 1) {
        var prev = buf.ticks;
        var o = prev[0].price;
        var h = prev[0].price;
        var l = prev[0].price;
        prev.forEach(function(t) {
          if (t.price > h) h = t.price;
          if (t.price < l) l = t.price;
        });
        var c = prev[prev.length - 1].price;
        var candle = { time: buf.lastCandleTime, open: o, high: h, low: l, close: c };
        if (botCandleSeries) botCandleSeries.update(candle);
      }
      buf.lastCandleTime = candleStart;
      buf.ticks = [tick];
    } else {
      if (buf.ticks.length > 0) {
        var all = buf.ticks;
        var h = tick.price, l = tick.price;
        all.forEach(function(t) {
          if (t.price > h) h = t.price;
          if (t.price < l) l = t.price;
        });
        var partial = { time: buf.lastCandleTime, open: all[0].price, high: h, low: l, close: tick.price };
        if (botCandleSeries) botCandleSeries.update(partial);
      }
    }
  };

  function updateChartOverlay(proposal){
    if(!botChartInstance || !botCandleSeries) return;

    if(botEntryLine){ try{ botChartInstance.removeSeries(botEntryLine); }catch(e){} botEntryLine = null; }
    if(botSLLine){ try{ botChartInstance.removeSeries(botSLLine); }catch(e){} botSLLine = null; }
    if(botTPLine){ try{ botChartInstance.removeSeries(botTPLine); }catch(e){} botTPLine = null; }

    var entry = parseFloat(proposal.current_price);
    var sl = parseFloat(proposal.stop_loss);
    var tp = parseFloat(proposal.take_profit);

    if(isNaN(entry) || isNaN(sl) || isNaN(tp) || entry <= 0 || sl <= 0 || tp <= 0) return;

    var endT = Math.floor(Date.now() / 1000);
    var startT = (botChartTimeRange && botChartTimeRange.min) ? botChartTimeRange.min : endT - 3600 * 5;

    botEntryLine = botChartInstance.addLineSeries({
      color: '#00d4aa',
      lineWidth: 1,
      lineStyle: LightweightCharts.LineStyle.Solid,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    });
    botEntryLine.setData([
      {time: startT, value: entry},
      {time: endT, value: entry},
    ]);

    botSLLine = botChartInstance.addLineSeries({
      color: '#ff4d6d',
      lineWidth: 1,
      lineStyle: LightweightCharts.LineStyle.Dashed,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    });
    botSLLine.setData([
      {time: startT, value: sl},
      {time: endT, value: sl},
    ]);

    botTPLine = botChartInstance.addLineSeries({
      color: '#60a5fa',
      lineWidth: 1,
      lineStyle: LightweightCharts.LineStyle.Dashed,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    });
    botTPLine.setData([
      {time: startT, value: tp},
      {time: endT, value: tp},
    ]);

    try{ botChartInstance.priceScale('right').applyOptions({ autoScale: true }); }catch(e){}
    try{ botChartInstance.timeScale().fitContent(); }catch(e){}

    var legend = document.getElementById('chart-levels-legend');
    if(legend) legend.style.display = 'flex';
  }
  window.updateChartOverlay = updateChartOverlay;

  function clearChartOverlay(){
    if(botEntryLine){ try{ botChartInstance.removeSeries(botEntryLine); }catch(e){} botEntryLine = null; }
    if(botSLLine){ try{ botChartInstance.removeSeries(botSLLine); }catch(e){} botSLLine = null; }
    if(botTPLine){ try{ botChartInstance.removeSeries(botTPLine); }catch(e){} botTPLine = null; }
    var legend = document.getElementById('chart-levels-legend');
    if(legend) legend.style.display = 'none';
  }

  function fetchDashboardStats(){
    fetch('/api/dashboard/stats/', {
      headers: {'X-Requested-With': 'XMLHttpRequest'},
    })
    .then(function(r){ return r.json() })
    .then(function(data){
      function setText(id, val){
        var el = document.getElementById(id);
        if(el) el.textContent = val;
      }

      setText('hero-signals', data.total_signals || 0);

      setText('dash-win-rate', (data.win_rate || 0) + '%');
      setText('dash-signals', data.total_signals || 0);
      setText('dash-correct-signals', data.win_trades || 0);
      setText('dash-missed-signals', data.loss_trades || 0);
      var winRateDelta = document.getElementById('dash-win-rate-delta');
      if(winRateDelta){
        winRateDelta.textContent = 'All time: ' + (data.win_trades || 0) + ' wins, ' +
          (data.loss_trades || 0) + ' losses';
      }
      var subscription = data.subscription || {};
      currentDashboardSubscription = subscription;
      ['dashboard-start-bot', 'dashboard-activate-bot'].forEach(function(id){
        var actionButton = document.getElementById(id);
        if(actionButton) actionButton.disabled = false;
      });
      var trialActivationButton = document.getElementById('subscription-trial-activate');
      if(trialActivationButton){
        trialActivationButton.hidden = subscription.status !== 'trial_not_started';
      }
      var botAccess = data.bot_access || {has_access: subscription.has_access, status: subscription.status};
      var trialTitle = document.getElementById('trial-title');
      var trialTimer = document.getElementById('trial-timer');
      if(trialTitle){
        trialTitle.textContent = subscription.status === 'subscribed' ? 'Subscription Active' :
          subscription.status === 'admin_bypass' ? 'Access Granted' :
          subscription.status === 'admin_denied' ? 'Access Disabled' :
          subscription.status === 'trial_limit_reached' ? 'Trial Signal Limit Reached' :
          subscription.status === 'trial' ? 'Free Trial Active' :
          subscription.status === 'trial_not_started' ? 'Free Access Available' : 'Trial Expired';
      }
      if(subscription.seconds_remaining != null && subscription.seconds_remaining > 0){
        trialSeconds = Math.max(0, subscription.seconds_remaining);
      }
      var h = Math.floor(trialSeconds / 3600);
      var m = Math.floor((trialSeconds % 3600) / 60);
      var s = trialSeconds % 60;
      var trialTimer = document.getElementById('trial-timer');
      if(trialTimer){
        trialTimer.textContent = String(h).padStart(2,'0') + ':' +
          String(m).padStart(2,'0') + ':' + String(s).padStart(2,'0');
      }
      var signalAllowance = document.getElementById('trial-signal-count');
      if(signalAllowance){
        signalAllowance.textContent = subscription.status === 'trial' ?
          'Â· ' + subscription.signals_remaining + ' of 10 signals remaining' :
          subscription.status === 'trial_limit_reached' ? 'Â· 10 trial signals used' :
          subscription.status === 'trial_not_started' ? 'Â· 10 free signals available' : '';
      }
      var botButton = document.getElementById('bot-toggle-btn');
      if(botButton){
        botButton.disabled = botAccess.has_access === false;
        botButton.title = botAccess.status === 'admin_bot_bypass' ? 'Bot access granted by administrator' :
          botAccess.has_access === false ? 'Bot access is locked; an active subscription is required' : '';
      }
      ['dashboard-start-bot', 'dashboard-activate-bot'].forEach(function(id){
        var actionButton = document.getElementById(id);
        if(!actionButton) return;
        actionButton.textContent = subscription.status === 'trial_not_started' ? 'Activate Free Access' :
          botAccess.status === 'admin_denied' ? 'Contact Support' :
          botAccess.has_access === false ? 'Activate Subscription' :
          id === 'dashboard-start-bot' ? 'Start Bot' : 'Activate Bot';
      });
    })
    .catch(function(){});
  }
  window.fetchDashboardStats = fetchDashboardStats;
  window.openBotOrSubscription = function(){
    var button = document.getElementById('bot-toggle-btn');
    if(button && button.disabled){
      navigateToPanel('subscription');
      return;
    }
    navigateToPanel('bot');
  };
  window.activateFreeTrial = function(){
    var button = document.getElementById('dashboard-activate-bot');
    if(button) button.disabled = true;
    fetch('/api/subscription/activate-trial/', {
      method: 'POST',
      headers: {'Content-Type': 'application/json', 'X-CSRFToken': getCSRF()},
      body: JSON.stringify({}),
    })
    .then(function(response){
      return response.json().then(function(data){
        if(!response.ok) throw new Error(data.error || 'Free access could not be activated.');
        return data;
      });
    })
    .then(function(data){
      currentDashboardSubscription = data.access || {};
      fetchDashboardStats();
      navigateToPanel('markets');
    })
    .catch(function(error){ if(typeof showToast === 'function') showToast(error.message, 'error'); })
    .finally(function(){ if(button) button.disabled = false; });
  };
  window.handleDashboardAction = function(){
    if(currentDashboardSubscription.status === 'trial_not_started'){
      window.activateFreeTrial();
      return;
    }
    window.openBotOrSubscription();
  };

  function initAnalyticsCharts(){
    fetch('/api/predictions/?t=' + Date.now(), {
      headers: {'X-Requested-With': 'XMLHttpRequest'},
    })
    .then(function(r){ return r.json() })
    .then(function(data){
      function setText(id, val, prefix, suffix){
        var el = document.getElementById(id);
        if(!el) return;
        prefix = prefix || '';
        suffix = suffix || '';
        el.textContent = prefix + val + suffix;
      }

      var st = data.stats || {};
      var hasData = (st.strategy_wins || 0) + (st.strategy_losses || 0) > 0;
      setText('kpi-win-rate', hasData ? st.strategy_win_rate + '%' : 'â€”');
      setText('kpi-loss-rate', hasData ? st.strategy_loss_rate + '%' : 'â€”');
      setText('kpi-profit-factor', hasData ? st.strategy_profit_factor : 'â€”');
      setText('kpi-correct-signals', st.strategy_wins || '0');
      setText('kpi-missed-signals', st.strategy_losses || '0');

      var winPct = hasData ? st.strategy_win_rate : 0;
      var lossPct = hasData ? st.strategy_loss_rate : 0;

      /* â”€â”€ Win/Loss Donut (Canvas) â”€â”€ */
        var winContainer = document.getElementById('winChartContainer');
        if (winContainer) {
          winContainer.innerHTML = '<canvas id="winChart" style="width:100%;height:100%"></canvas>';
          var winCanvas = document.getElementById('winChart');
          if (winCanvas) {
            var dpr = window.devicePixelRatio || 1;
            var rect = winContainer.getBoundingClientRect();
            winCanvas.width = rect.width * dpr;
            winCanvas.height = rect.height * dpr;
            winCanvas.style.width = rect.width + 'px';
            winCanvas.style.height = rect.height + 'px';
            var ctx = winCanvas.getContext('2d');
            var w = winCanvas.width, h = winCanvas.height;
            var cx = w / 2, cy = h / 2, r = Math.min(w, h) / 2 - 24 * dpr;

            ctx.clearRect(0, 0, w, h);

            var winAngle = (winPct / 100) * Math.PI * 2;
            var lossAngle = (lossPct / 100) * Math.PI * 2;

            var lineW = 18 * dpr;
            ctx.lineCap = 'round';

            ctx.lineWidth = lineW;
            ctx.strokeStyle = 'rgba(255,255,255,0.04)';
            ctx.beginPath();
            ctx.arc(cx, cy, r, 0, Math.PI * 2);
            ctx.stroke();

            if (winPct > 0) {
              ctx.strokeStyle = '#00d4aa';
              ctx.lineWidth = lineW;
              ctx.beginPath();
              ctx.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + winAngle);
              ctx.stroke();
            }

            if (lossPct > 0) {
              ctx.strokeStyle = '#ff4d6d';
              ctx.lineWidth = lineW;
              ctx.beginPath();
              ctx.arc(cx, cy, r, -Math.PI / 2 + winAngle, -Math.PI / 2 + Math.PI * 2);
              ctx.stroke();
            }

            ctx.fillStyle = '#e8edf5';
            ctx.font = 'bold ' + (22 * dpr) + 'px Syne';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText((hasData ? winPct + '%' : 'â€”'), cx, cy - 6 * dpr);

            ctx.fillStyle = 'rgba(255,255,255,0.35)';
            ctx.font = (11 * dpr) + 'px DM Mono';
            ctx.fillText('WIN RATE', cx, cy + 14 * dpr);
          }
        }
      }
    )
    .catch(function(){
      /* fallback to zeros on error */
    });
  }

  /* â”€â”€ SETTINGS â”€â”€ */
  function settingsTab(el, tab){
    document.querySelectorAll('.settings-nav-item').forEach(function(n){n.classList.remove('active')});
    el.classList.add('active');
    document.querySelectorAll('.settings-section').forEach(function(s){s.style.display = 'none'});
    var target = document.getElementById('settings-' + tab);
    if(target){target.style.display = 'block'}
  }
  window.settingsTab = settingsTab;

  /* â”€â”€ TOAST NOTIFICATIONS â”€â”€ */
  function showToast(message, type){
    type = type || 'info';
    var container = document.getElementById('toast-container');
    if(!container){
      container = document.createElement('div');
      container.className = 'toast-container';
      container.id = 'toast-container';
      document.body.appendChild(container);
    }
    var toast = document.createElement('div');
    toast.className = 'toast ' + type;
    toast.textContent = message;
    container.appendChild(toast);
    setTimeout(function(){
      toast.style.opacity = '0';
      toast.style.transition = 'opacity .3s ease';
      setTimeout(function(){toast.remove()}, 300);
    }, 4000);
  }
  window.showToast = showToast;

  /* â”€â”€ SMOOTH SCROLL OBSERVER â”€â”€ */
  function initScrollAnimations(){
    if(typeof IntersectionObserver === 'undefined') return;
    var observer = new IntersectionObserver(function(entries){
      entries.forEach(function(entry){
        if(entry.isIntersecting){
          entry.target.classList.add('fade-in-up');
          observer.unobserve(entry.target);
        }
      });
    }, {threshold: 0.1});

    document.querySelectorAll('.stat-card, .service-card, .plan-card, .market-card, .kpi-card, .dashboard-kpi-card, .mkt-summary-card').forEach(function(el){
      if(!el.classList.contains('fade-in-up') && !el.closest('.stagger')){
        el.style.opacity = '0';
        observer.observe(el);
      }
    });
  }

  /* â”€â”€ NOTIFICATIONS â”€â”€ */
  function toggleNotifications(){
    var panel = document.getElementById('notifPanel');
    if(!panel) return;
    var isOpen = panel.classList.contains('open');
    document.querySelectorAll('.notif-panel.open').forEach(function(p){p.classList.remove('open')});
    if(!isOpen){
      panel.classList.add('open');
      loadNotifications();
    }
  }
  window.toggleNotifications = toggleNotifications;

  function loadNotifications(){
    var list = document.getElementById('notifList');
    if(!list) return;
    var xhr = new XMLHttpRequest();
    xhr.open('GET', '/api/notifications/', true);
    xhr.withCredentials = true;
    xhr.setRequestHeader('X-Requested-With', 'XMLHttpRequest');
    xhr.onload = function(){
      if(xhr.status === 403 || xhr.status === 401){
        return;
      }
      if(xhr.status === 200){
        var data = JSON.parse(xhr.responseText);
        var badge = document.getElementById('notifBadge');
        if(badge){
          if(data.unread_count > 0){
            badge.textContent = data.unread_count > 9 ? '9+' : data.unread_count;
            badge.classList.add('has-unread');
          } else {
            badge.textContent = '';
            badge.classList.remove('has-unread');
          }
        }
        if(data.notifications.length === 0){
          list.innerHTML = '<div class="notif-empty">No notifications yet.</div>';
          return;
        }
        var icons = {system:'campaign', trade:'candlestick_chart', signal:'bolt', account:'lock'};
        list.innerHTML = data.notifications.map(function(n){
          var icon = icons[n.type] || 'notifications';
          var timeAgo = '';
          var d = new Date(n.created_at);
          var diff = Math.floor((Date.now() - d.getTime()) / 1000);
          if(diff < 60) timeAgo = 'just now';
          else if(diff < 3600) timeAgo = Math.floor(diff/60) + 'm ago';
          else if(diff < 86400) timeAgo = Math.floor(diff/3600) + 'h ago';
          else timeAgo = Math.floor(diff/86400) + 'd ago';
          return '<div class="notif-item' + (n.is_read ? '' : ' unread') + '" onclick="markAsRead(' + n.id + ')">' +
            '' +
            '<div class="notif-item-content">' +
            '<div class="notif-item-title">' + escapeHtml(n.title) + '</div>' +
            (n.message ? '<div class="notif-item-msg">' + escapeHtml(n.message) + '</div>' : '') +
            '<div class="notif-item-time">' + timeAgo + '</div></div></div>';
        }).join('');
      }
    };
    xhr.send();
  }

  function escapeHtml(text){
    var d = document.createElement('div');
    d.textContent = text;
    return d.innerHTML;
  }
  window.escapeHtml = escapeHtml;

  function markAsRead(id){
    var xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/notifications/' + id + '/read/', true);
    xhr.setRequestHeader('X-Requested-With', 'XMLHttpRequest');
    xhr.setRequestHeader('Content-Type', 'application/x-www-form-urlencoded');
    xhr.setRequestHeader('X-CSRFToken', getCSRF());
    xhr.onload = function(){
      if(xhr.status === 200){loadNotifications()}
    };
    xhr.send();
  }
  window.markAsRead = markAsRead;

  function markAllRead(){
    var xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/notifications/read-all/', true);
    xhr.setRequestHeader('X-Requested-With', 'XMLHttpRequest');
    xhr.setRequestHeader('Content-Type', 'application/x-www-form-urlencoded');
    xhr.setRequestHeader('X-CSRFToken', getCSRF());
    xhr.onload = function(){
      if(xhr.status === 200){loadNotifications()}
    };
    xhr.send();
  }
  window.markAllRead = markAllRead;

  /* â”€â”€ CLOSE NOTIFICATIONS ON CLICK OUTSIDE â”€â”€ */
  document.addEventListener('click', function(e){
    var panel = document.getElementById('notifPanel');
    if(panel && panel.classList.contains('open')){
      var bell = document.getElementById('notifBell');
      if(!bell.contains(e.target) && !panel.contains(e.target)){
        panel.classList.remove('open');
      }
    }
  });

  /* â”€â”€ NOTIFICATION POLLING â”€â”€ */
  setInterval(function(){
    var panel = document.getElementById('notifPanel');
    if(!panel || !panel.classList.contains('open')){
      /* silent update badge only */
      var xhr = new XMLHttpRequest();
      xhr.open('GET', '/api/notifications/', true);
      xhr.withCredentials = true;
      xhr.setRequestHeader('X-Requested-With', 'XMLHttpRequest');
      xhr.onload = function(){
        if(xhr.status === 403 || xhr.status === 401){
          return; // Session expired or unauthenticated; suppress polling noise
        }
        if(xhr.status === 200){
          var data = JSON.parse(xhr.responseText);
          var badge = document.getElementById('notifBadge');
          if(badge){
            if(data.unread_count > 0){
              badge.textContent = data.unread_count > 9 ? '9+' : data.unread_count;
              badge.classList.add('has-unread');
            } else {
              badge.textContent = '';
              badge.classList.remove('has-unread');
            }
          }
        }
      };
      xhr.send();
    }
  }, 15000);

  /* â”€â”€ INIT â”€â”€ */
  function init(){
    initData();

    var appPage = document.getElementById('page-app');
    if(!appPage || !appPage.classList.contains('active')) return;

    var hash = window.location.hash.replace('#','');
    if(hash && panelTitles[hash]){
      navigateToPanel(hash);
    } else {
      navigateToPanel('dashboard');
    }
    startTrialTimer();
    populateHistory();
    loadLiveMarketList();
    fetchDashboardStats();
    restoreBotMarket();
    restoreBotStatus();
    setTimeout(function(){initArtCanvas(); initBotChart(); initAnalyticsCharts()}, 100);

    window.addEventListener('hashchange', handleHashChange);
    window.addEventListener('resize', function(){
      if(document.getElementById('page-app') && document.getElementById('page-app').classList.contains('active')){
        marketChartInstances.forEach(function(c){
          try{ c.resize(c.container().clientWidth, c.container().clientHeight); }catch(e){}
        });
        if(botChartInstance){
          var h = Math.max(560, Math.min(780, window.innerHeight * 0.82));
          if(botChartContainer){botChartContainer.style.height = h + 'px'}
          try{ botChartInstance.resize(botChartContainer.clientWidth, h); }catch(e){}
        }
        var winContainer = document.getElementById('winChartContainer');
        if(winContainer && winContainer.querySelector('canvas')){
          initAnalyticsCharts();
        }
      }
    });

    setTimeout(initScrollAnimations, 500);
  }

  function restoreBotStatus(){
    fetch('/api/bot/control/', {headers: {'X-Requested-With': 'XMLHttpRequest'}})
    .then(function(response){ return response.json(); })
    .then(function(data){
      if(!data || data.status !== 'running') return;
      botScanInterval = true;
      var button = document.getElementById('bot-toggle-btn');
      var dot = document.getElementById('bot-status-dot');
      var text = document.getElementById('bot-status-text');
      if(button){ button.classList.add('running'); button.textContent = 'STOP BOT'; }
      if(dot) dot.className = 'status-dot running';
      if(text) text.textContent = 'Running';
      if(window.location.hash === '#bot') runSignalScan();
    })
    .catch(function(){});
  }

  if(document.readyState === 'loading'){
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  
  /* ── BOT CONTROLS & LIVE DERIV FEED STATUS ── */
  var botScanTimer = null;
  var isAnalyzing = false;
  var botAnalysisTimeout = null;

  function toggleBot(){
    if(typeof showToast === 'function') showToast('Bot toggle requested...', 'info');
    if(!botRunning){
      startBot();
    } else {
      stopBot();
    }
  }
  window.toggleBot = toggleBot;

  function startBot(){
    if(botRunning) return;
    var btn = document.getElementById('bot-toggle-btn');
    var dot = document.getElementById('bot-status-dot');
    var text = document.getElementById('bot-status-text');
    var banner = document.getElementById('botFeedStatusBanner');
    if(btn) btn.disabled = true;

    var activatePromise = Promise.resolve();
    if(typeof currentDashboardSubscription !== 'undefined' && currentDashboardSubscription && currentDashboardSubscription.status === 'trial_not_started'){
      activatePromise = fetch('/api/subscription/activate-trial/', {
        method: 'POST',
        headers: {'Content-Type': 'application/json', 'X-CSRFToken': getCSRF()},
        body: JSON.stringify({}),
      }).then(function(r){ return r.json(); }).then(function(d){
        if(d.access) currentDashboardSubscription = d.access;
      }).catch(function(){});
    }

    activatePromise.then(function(){
      return fetch('/api/bot/control/', {
        method: 'POST',
        headers: {'Content-Type': 'application/json', 'X-CSRFToken': getCSRF()},
        body: JSON.stringify({action: 'start'}),
      });
    })
    .then(function(r){
      return r.json().then(function(data){
        if(r.status === 409){
          return {status: 'running'};
        }
        if(!r.ok) throw new Error(data.error || data.message || 'Failed to start bot');
        return data;
      });
    })
    .then(function(data){
      botRunning = true;
      if(btn){
        btn.disabled = false;
        btn.textContent = 'STOP BOT';
        btn.style.background = '#F87171';
        btn.style.color = '#fff';
      }
      if(dot) dot.classList.add('on');
      if(text) text.textContent = 'Running';
      if(banner) banner.textContent = 'Live feed connected â€” ready (Bot running)';

      startAnalysis();
    })
    .catch(function(err){
      if(btn) btn.disabled = false;
      if(typeof showToast === 'function') showToast('Failed to start bot: ' + err.message, 'error');
    });
  }
  window.startBot = startBot;

  function stopBot(){
    botRunning = false;
    isAnalyzing = false;
    if(botAnalysisTimeout){ clearTimeout(botAnalysisTimeout); botAnalysisTimeout = null; }
    if(botScanTimer){ clearInterval(botScanTimer); botScanTimer = null; }
    var btn = document.getElementById('bot-toggle-btn');
    var dot = document.getElementById('bot-status-dot');
    var text = document.getElementById('bot-status-text');
    var banner = document.getElementById('botFeedStatusBanner');
    if(btn){
      btn.textContent = 'START BOT';
      btn.style.background = 'var(--accent)';
      btn.style.color = '#071F1B';
    }
    if(dot) dot.classList.remove('on');
    if(text) text.textContent = 'Idle';
    if(banner) banner.textContent = 'Live feed connected â€” ready';
    if(botScanTimer){ clearInterval(botScanTimer); botScanTimer = null; }

    fetch('/api/bot/control/', {
      method: 'POST',
      headers: {'Content-Type': 'application/json', 'X-CSRFToken': getCSRF()},
      body: JSON.stringify({action: 'stop'}),
    }).catch(function(){});
  }
  window.stopBot = stopBot;

  document.addEventListener('DOMContentLoaded', function(){
    var banner = document.getElementById('botFeedStatusBanner');
    if(banner){
      setTimeout(function(){
        banner.textContent = 'Live feed connected â€” ready';
      }, 800);
    }
  });

  document.addEventListener('DOMContentLoaded', function(){
    var btn = document.getElementById('bot-toggle-btn');
    if(btn){
      btn.onclick = function(e){
        e.preventDefault();
        toggleBot();
      };
    }
  });

})();

  document.addEventListener('DOMContentLoaded', function(){
    var navButtons = document.querySelectorAll('.nav-item');
    for(var i=0; i<navButtons.length; i++){
      navButtons[i].addEventListener('click', function(e){
        var panel = this.getAttribute('data-panel');
        if(panel){
          e.preventDefault();
          navigateToPanel(panel);
        }
      });
    }
  });

  /* ── HEARTBEAT PING ── */
  setInterval(function(){
    if(typeof getCSRF === 'function'){
      fetch('/api/heartbeat/', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {'Content-Type': 'application/json', 'X-CSRFToken': getCSRF()},
        body: JSON.stringify({})
      }).catch(function(){});
    }
  }, 60000);

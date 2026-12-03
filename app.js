(() => {
  const STORAGE_KEYS = {
    BUSES: 'purulia_static_buses_v1',
    SUGGESTIONS: 'purulia_static_suggestions_v1',
    ADMIN_CREDS: 'purulia_static_admin_creds_v1',
    ADMIN_SESSION: 'purulia_static_admin_session_v1',
    QUICK_ROUTES: 'purulia_quick_routes'
  };

  const DEFAULT_ADMIN = {
    id: 1,
    username: 'admin',
    display_name: 'Purulia Transit Admin',
    password_plain_default: 'purulia123'
  };

  const state = {
    defaultBuses: [],
    buses: [],
    filteredBuses: [],
    places: [],
    admin: null,
    suggestions: [],
    quickDirection: 'all',
    activeView: 'search',
    savedQuickRoutes: JSON.parse(localStorage.getItem(STORAGE_KEYS.QUICK_ROUTES) || 'null') || [
      { from: 'Purulia', to: 'Kolkata', label: 'Purulia → Kolkata' },
      { from: 'Kolkata', to: 'Purulia', label: 'Kolkata → Purulia' },
      { from: 'Purulia', to: 'Asansol', label: 'Purulia → Asansol' },
      { from: 'Purulia', to: 'Ranchi', label: 'Purulia → Ranchi' },
      { from: 'Purulia', to: 'Ayodhya Hills', label: 'Purulia → Ayodhya Hills' }
    ]
  };

  // DOM helpers
  const $ = (id) => document.getElementById(id);

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatTime12(hhmm) {
    const [hStr, mStr] = String(hhmm || '').split(':');
    const h = Number(hStr);
    const m = Number(mStr);
    if (Number.isNaN(h) || Number.isNaN(m)) return hhmm || '--:--';
    const suffix = h >= 12 ? 'PM' : 'AM';
    const h12 = h % 12 === 0 ? 12 : h % 12;
    return `${h12}:${String(m).padStart(2, '0')} ${suffix}`;
  }

  function statusClass(status) {
    const s = String(status || '').toLowerCase();
    if (s.includes('run')) return 'status-running';
    if (s.includes('delay')) return 'status-delayed';
    if (s.includes('cancel')) return 'status-cancelled';
    return 'status-on-time';
  }

  function showToast(msg) {
    const toast = $('toast');
    toast.textContent = msg;
    toast.classList.remove('hidden');
    clearTimeout(showToast._timer);
    showToast._timer = setTimeout(() => toast.classList.add('hidden'), 2800);
  }

  // Static data & filtering helpers (ported from server.js)
  function normalizePlace(value) {
    return String(value || '')
      .toLowerCase()
      .replace(/\([^)]*\)/g, ' ')
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function matchesPlace(haystack, query) {
    const q = normalizePlace(query);
    if (!q) return true;
    const h = normalizePlace(haystack);
    return h.includes(q) || q.includes(h);
  }

  function getOrderedStops(bus) {
    if (Array.isArray(bus.stops) && bus.stops.length > 0) {
      return bus.stops.map((s) => s.stop);
    }
    const viaList = String(bus.via || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    return [bus.origin, ...viaList, bus.destination];
  }

  function matchesFromTo(bus, fromQuery, toQuery) {
    const stops = getOrderedStops(bus);
    const fromNorm = normalizePlace(fromQuery);
    const toNorm = normalizePlace(toQuery);

    if (fromNorm && toNorm) {
      let fromIdx = -1;
      let toIdx = -1;
      for (let i = 0; i < stops.length; i++) {
        if (fromIdx === -1 && matchesPlace(stops[i], fromQuery)) {
          fromIdx = i;
        }
        if (matchesPlace(stops[i], toQuery)) {
          toIdx = i;
        }
      }
      return fromIdx !== -1 && toIdx !== -1 && fromIdx < toIdx;
    }

    if (fromNorm) {
      return stops.slice(0, Math.max(1, stops.length - 1)).some((s) => matchesPlace(s, fromQuery));
    }

    if (toNorm) {
      return stops.slice(1).some((s) => matchesPlace(s, toQuery)) || matchesPlace(bus.destination, toQuery);
    }

    return true;
  }

  function getDayShortName(dateStr) {
    if (!dateStr) return null;
    const parts = String(dateStr).split('-').map(Number);
    if (parts.length !== 3 || parts.some(Number.isNaN)) return null;
    const d = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
    if (Number.isNaN(d.getTime())) return null;
    const names = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    return names[d.getUTCDay()];
  }

  function operatesOnDate(bus, dateStr) {
    const day = getDayShortName(dateStr);
    if (!day) return true;
    const days = String(bus.days_of_week || 'Daily').toLowerCase();
    if (days.includes('daily') || days.includes('all')) return true;
    return days.includes(day.toLowerCase());
  }

  function filterBusesLocal(buses, filters) {
    const from = filters.from || '';
    const to = filters.to || '';
    const busType = filters.busType || '';
    const date = filters.date || '';
    const direction = filters.direction || '';
    const q = (filters.q || '').trim().toLowerCase();

    return buses
      .filter((bus) => {
        if (!matchesFromTo(bus, from, to)) return false;

        if (busType && busType !== 'All') {
          const typeLower = busType.toLowerCase();
          const matchesType =
            String(bus.bus_type || '').toLowerCase() === typeLower ||
            String(bus.operator || '').toLowerCase() === typeLower;
          if (!matchesType) return false;
        }

        if (date && !operatesOnDate(bus, date)) return false;

        if (direction === 'from_purulia') {
          if (!normalizePlace(bus.origin).includes('purulia')) return false;
        } else if (direction === 'to_purulia') {
          if (!normalizePlace(bus.destination).includes('purulia')) return false;
        }

        if (q) {
          const searchable = [
            bus.bus_name,
            bus.bus_number,
            bus.operator,
            bus.bus_type,
            bus.origin,
            bus.destination,
            bus.via
          ]
            .join(' ')
            .toLowerCase();
          if (!searchable.includes(q)) return false;
        }

        return true;
      })
      .sort((a, b) => String(a.departure_time || '').localeCompare(String(b.departure_time || '')));
  }

  function computeLocations(buses) {
    const placeSet = new Set(['Purulia']);
    for (const bus of buses) {
      if (bus.origin) placeSet.add(bus.origin);
      if (bus.destination) placeSet.add(bus.destination);
      for (const s of bus.stops || []) {
        if (s.stop) placeSet.add(s.stop);
      }
      for (const v of String(bus.via || '').split(',')) {
        const trimmed = v.trim();
        if (trimmed) placeSet.add(trimmed);
      }
    }
    return [...placeSet].sort((a, b) => {
      if (a === 'Purulia') return -1;
      if (b === 'Purulia') return 1;
      return a.localeCompare(b);
    });
  }

  // Local persistence helpers
  async function hashText(text) {
    if (window.crypto && window.crypto.subtle) {
      const data = new TextEncoder().encode(String(text));
      const digest = await window.crypto.subtle.digest('SHA-256', data);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    }
    return `plain:${String(text)}`;
  }

  async function getAdminCreds() {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEYS.ADMIN_CREDS) || 'null');
    if (saved && saved.username && saved.passwordHash) return saved;
    const creds = {
      id: DEFAULT_ADMIN.id,
      username: DEFAULT_ADMIN.username,
      display_name: DEFAULT_ADMIN.display_name,
      passwordHash: await hashText(DEFAULT_ADMIN.password_plain_default)
    };
    localStorage.setItem(STORAGE_KEYS.ADMIN_CREDS, JSON.stringify(creds));
    return creds;
  }

  function saveBusesToLocal(buses) {
    localStorage.setItem(STORAGE_KEYS.BUSES, JSON.stringify(buses));
  }

  function loadSuggestionsFromLocal() {
    return JSON.parse(localStorage.getItem(STORAGE_KEYS.SUGGESTIONS) || '[]');
  }

  function saveSuggestionsToLocal(suggestions) {
    localStorage.setItem(STORAGE_KEYS.SUGGESTIONS, JSON.stringify(suggestions));
  }

  // Dynamic greeting
  function setGreeting() {
    const hour = new Date().getHours();
    let greet = 'Good Evening!';
    if (hour < 12) greet = 'Good Morning!';
    else if (hour < 17) greet = 'Good Afternoon!';
    $('greetingText').textContent = greet;

    const today = new Date();
    const yyyy = today.getFullYear();
    const mm = String(today.getMonth() + 1).padStart(2, '0');
    const dd = String(today.getDate()).padStart(2, '0');
    $('journeyDateInput').value = `${yyyy}-${mm}-${dd}`;
  }

  // Navigation
  function switchView(viewName) {
    state.activeView = viewName;
    document.querySelectorAll('.view').forEach((el) => el.classList.remove('active'));
    $(`view-${viewName}`).classList.add('active');

    document.querySelectorAll('.bottom-nav-item').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.nav === viewName);
    });

    closeDrawer();
    if (viewName === 'routes') renderTimetableTable();
    if (viewName === 'account') renderAccountView();
  }

  function openDrawer() {
    $('drawerBackdrop').classList.remove('hidden');
    $('navDrawer').classList.remove('hidden');
  }

  function closeDrawer() {
    $('drawerBackdrop').classList.add('hidden');
    $('navDrawer').classList.add('hidden');
  }

  // Modal
  function openModal(title, htmlContent) {
    $('modalTitle').textContent = title;
    $('modalBody').innerHTML = htmlContent;
    $('modalOverlay').classList.remove('hidden');
  }

  function closeModal() {
    $('modalOverlay').classList.add('hidden');
    $('modalBody').innerHTML = '';
  }

  // Load initial data
  function loadLocations() {
    state.places = computeLocations(state.buses);
    const datalist = $('placesList');
    datalist.innerHTML = state.places.map((p) => `<option value="${escapeHtml(p)}"></option>`).join('');
  }

  async function loadAllBuses() {
    const res = await fetch('./data/buses.json', { cache: 'no-store' });
    if (!res.ok) {
      throw new Error(`Failed to fetch buses.json (${res.status})`);
    }
    const jsonBuses = await res.json();
    state.defaultBuses = Array.isArray(jsonBuses) ? jsonBuses : [];

    const localOverride = JSON.parse(localStorage.getItem(STORAGE_KEYS.BUSES) || 'null');
    state.buses = Array.isArray(localOverride) ? localOverride : [...state.defaultBuses];

    loadLocations();
    applySearchFilters();
    renderTimetableTable();
    if (state.admin) renderAdminDashboard();
  }

  async function checkAdminSession() {
    const session = JSON.parse(localStorage.getItem(STORAGE_KEYS.ADMIN_SESSION) || 'null');
    if (session && session.expiresAt && session.expiresAt > Date.now()) {
      const creds = await getAdminCreds();
      state.admin = {
        id: creds.id,
        username: creds.username,
        display_name: creds.display_name
      };
    } else {
      localStorage.removeItem(STORAGE_KEYS.ADMIN_SESSION);
      state.admin = null;
    }
    updateAdminUiState();
  }

  function updateAdminUiState() {
    const isAdmin = Boolean(state.admin);
    $('adminHeaderBadge').classList.toggle('hidden', !isAdmin);
    $('routesAdminAddBtn').classList.toggle('hidden', !isAdmin);
    $('drawerAdminLink').textContent = isAdmin
      ? `Admin Panel (${state.admin.username})`
      : 'Admin Panel / Login';
    if (state.activeView === 'account') renderAccountView();
  }

  // Search & Filter logic
  function applySearchFilters() {
    const from = $('fromInput').value.trim();
    const to = $('toInput').value.trim();
    const busType = $('busTypeSelect').value;
    const date = $('journeyDateInput').value;

    state.filteredBuses = filterBusesLocal(state.buses, {
      from,
      to,
      busType,
      date,
      direction: state.quickDirection
    });
    renderSearchResults(from, to, date);
  }

  function directionLabel(bus) {
    const o = String(bus.origin || '').toLowerCase();
    const d = String(bus.destination || '').toLowerCase();
    if (o.includes('purulia')) return 'From Purulia';
    if (d.includes('purulia')) return 'To Purulia';
    return 'Connecting';
  }

  function renderSearchResults(from, to, date) {
    const list = $('searchBusList');
    const summary = $('resultsSummary');
    const heading = $('resultsHeading');

    if (from && to) {
      heading.textContent = `${from} → ${to}`;
    } else if (from) {
      heading.textContent = `Buses from ${from}`;
    } else if (to) {
      heading.textContent = `Buses to ${to}`;
    } else {
      heading.textContent = 'All Purulia Bus Services';
    }

    summary.textContent = `${state.filteredBuses.length} bus service(s) found${
      date ? ` for ${date}` : ''
    }`;

    if (state.filteredBuses.length === 0) {
      list.innerHTML = `
        <div class="bus-card">
          <p class="bus-name">No matching bus found</p>
          <p class="muted-text">Try swapping From/To, choosing "Select Bus Type", or clicking Reset to see all buses from/to Purulia.</p>
        </div>
      `;
      return;
    }

    list.innerHTML = state.filteredBuses
      .map((bus) => {
        const dirBadge = directionLabel(bus);
        const adminBtns = state.admin
          ? `<button type="button" class="outline-btn" data-edit-bus="${bus.id}">Edit</button>
             <button type="button" class="outline-btn danger" data-delete-bus="${bus.id}">Delete</button>`
          : '';
        return `
          <article class="bus-card">
            <div class="bus-card-top">
              <div>
                <h3 class="bus-name">${escapeHtml(bus.bus_name)}</h3>
                <div class="bus-meta-badges">
                  <span class="badge direction">${escapeHtml(dirBadge)}</span>
                  <span class="badge">${escapeHtml(bus.operator)}</span>
                  <span class="badge">${escapeHtml(bus.bus_type)}</span>
                  ${bus.bus_number ? `<span class="badge">${escapeHtml(bus.bus_number)}</span>` : ''}
                  <span class="badge ${statusClass(bus.status)}">${escapeHtml(bus.status)}</span>
                </div>
              </div>
              <div class="bus-fare">₹${escapeHtml(bus.fare)}</div>
            </div>

            <div class="bus-timing-row">
              <div class="time-block">
                <strong>${formatTime12(bus.departure_time)}</strong>
                <span>${escapeHtml(bus.origin)}</span>
              </div>
              <div class="duration-mid">
                <span>${escapeHtml(bus.duration || 'Direct')}</span>
                <div class="duration-line"></div>
                <span>${escapeHtml(bus.days_of_week)}</span>
              </div>
              <div class="time-block right">
                <strong>${formatTime12(bus.arrival_time)}</strong>
                <span>${escapeHtml(bus.destination)}</span>
              </div>
            </div>

            ${
              bus.via
                ? `<div class="bus-via"><strong>Via:</strong> ${escapeHtml(bus.via)}</div>`
                : ''
            }

            <div class="bus-card-actions">
              <span class="muted-text">${
                bus.live_location ? `📍 ${escapeHtml(bus.live_location)}` : ''
              }</span>
              <div class="btn-group">
                <button type="button" class="outline-btn" data-view-stops="${bus.id}">Timetable</button>
                <button type="button" class="outline-btn" data-track-bus="${bus.id}">Track</button>
                ${adminBtns}
              </div>
            </div>
          </article>
        `;
      })
      .join('');
  }

  // Stop-by-stop Timetable Modal
  function openStopTimetableModal(busId) {
    const bus = state.buses.find((b) => b.id === Number(busId));
    if (!bus) return;

    const stops =
      Array.isArray(bus.stops) && bus.stops.length > 0
        ? bus.stops
        : [
            { stop: bus.origin, arrival: bus.departure_time, departure: bus.departure_time, fare: 0 },
            { stop: bus.destination, arrival: bus.arrival_time, departure: bus.arrival_time, fare: bus.fare }
          ];

    const rowsHtml = stops
      .map(
        (s) => `
        <div class="stop-row">
          <div>
            <strong>${formatTime12(s.departure || s.arrival)}</strong>
            ${
              s.arrival && s.departure && s.arrival !== s.departure
                ? `<div class="muted-text">Arr ${formatTime12(s.arrival)}</div>`
                : ''
            }
          </div>
          <div class="stop-dot"></div>
          <div><strong>${escapeHtml(s.stop)}</strong></div>
          <div class="muted-text">${s.fare !== undefined ? `₹${escapeHtml(s.fare)}` : ''}</div>
        </div>
      `
      )
      .join('');

    openModal(
      `${bus.bus_name}`,
      `
      <div class="bus-meta-badges" style="margin-bottom:10px;">
        <span class="badge direction">${escapeHtml(directionLabel(bus))}</span>
        <span class="badge">${escapeHtml(bus.bus_type)}</span>
        <span class="badge">${escapeHtml(bus.days_of_week)}</span>
        <span class="badge ${statusClass(bus.status)}">${escapeHtml(bus.status)}</span>
      </div>
      <p class="muted-text" style="margin-bottom:8px;">
        <strong>Bus No:</strong> ${escapeHtml(bus.bus_number || 'N/A')} &bull;
        <strong>Operator:</strong> ${escapeHtml(bus.operator)} &bull;
        <strong>Helpline:</strong> ${escapeHtml(bus.contact_number || 'Stand Enquiry')}
      </p>
      <div class="stop-timeline">${rowsHtml}</div>
      `
    );
  }

  // Live Bus Tracker Modal
  function openLiveTrackerModal(focusBusId = null) {
    const busesToShow = focusBusId
      ? state.buses.filter((b) => b.id === Number(focusBusId))
      : state.buses;

    const cards = busesToShow
      .map((bus) => {
        const stops = bus.stops && bus.stops.length ? bus.stops : [{ stop: bus.origin }, { stop: bus.destination }];
        const stopNames = stops.map((s) => s.stop);
        const progressPct =
          bus.status === 'Running' ? 58 : bus.status === 'Delayed' ? 42 : bus.status === 'On Time' ? 18 : 8;
        return `
          <div class="guide-card">
            <div class="bus-card-top" style="margin-bottom:6px;">
              <div>
                <h4>${escapeHtml(bus.bus_name)}</h4>
                <span class="muted-text">${escapeHtml(bus.origin)} → ${escapeHtml(bus.destination)} (${formatTime12(bus.departure_time)})</span>
              </div>
              <span class="badge ${statusClass(bus.status)}">${escapeHtml(bus.status)}</span>
            </div>
            <p style="margin:6px 0;font-size:0.9rem;">
              <strong>Current Update:</strong> ${escapeHtml(bus.live_location || 'Scheduled departure from stand')}
            </p>
            <div style="background:#e5e0d8;height:8px;border-radius:999px;overflow:hidden;margin:8px 0;">
              <div style="width:${progressPct}%;height:100%;background:var(--accent);"></div>
            </div>
            <div class="muted-text" style="font-size:0.8rem;">
              Route Stops: ${escapeHtml(stopNames.join(' • '))}
            </div>
          </div>
        `;
      })
      .join('');

    openModal(
      focusBusId ? 'Live Bus Status' : 'Track Live Bus — Real-Time Location',
      `
      <p class="muted-text" style="margin-bottom:12px;">
        Live bus location &amp; stand status updates for services running from / to Purulia.
      </p>
      ${cards || '<p class="muted-text">No active buses right now.</p>'}
      `
    );
  }

  // Quick Search / Add a route Modal
  function openQuickSearchModal() {
    const presetsHtml = state.savedQuickRoutes
      .map(
        (r, idx) => `
        <div class="quick-route-chip">
          <div>
            <strong>${escapeHtml(r.label || `${r.from} → ${r.to}`)}</strong>
            <div class="muted-text">Tap Search to load timetable</div>
          </div>
          <div class="btn-group">
            <button type="button" class="primary-sm-btn" data-run-quick="${idx}">Search</button>
            <button type="button" class="outline-btn danger" data-remove-quick="${idx}">&times;</button>
          </div>
        </div>
      `
      )
      .join('');

    const adminShortcut = state.admin
      ? `<div style="margin-bottom:14px;padding:12px;border-radius:12px;background:var(--teal-soft);display:flex;justify-content:space-between;align-items:center;gap:10px;">
           <span><strong>Admin:</strong> Need to add a new bus timetable?</span>
           <button type="button" id="quickAddOfficialBusBtn" class="primary-sm-btn">+ Insert Bus</button>
         </div>`
      : '';

    openModal(
      'Quick Search & Add a Route',
      `
      ${adminShortcut}
      <h4 style="margin:0 0 8px;">Saved Quick Search Routes</h4>
      <div id="quickRoutesList">${presetsHtml}</div>
      <hr style="border:none;border-top:1px solid var(--line);margin:14px 0;" />
      <h4 style="margin:0 0 8px;">Add a Custom Quick Search Shortcut</h4>
      <form id="addQuickRouteForm" class="stack-form">
        <div class="bus-form-grid">
          <label>
            <span>From</span>
            <input id="quickFromInput" list="placesList" placeholder="e.g. Purulia" value="Purulia" required />
          </label>
          <label>
            <span>To</span>
            <input id="quickToInput" list="placesList" placeholder="e.g. Durgapur" required />
          </label>
        </div>
        <button type="submit" class="primary-sm-btn">Save &amp; Search Route</button>
      </form>
      `
    );

    const officialBtn = $('quickAddOfficialBusBtn');
    if (officialBtn) {
      officialBtn.addEventListener('click', () => {
        closeModal();
        openBusEditorModal(null);
      });
    }

    $('modalBody').querySelectorAll('[data-run-quick]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const item = state.savedQuickRoutes[Number(btn.dataset.runQuick)];
        if (!item) return;
        $('fromInput').value = item.from;
        $('toInput').value = item.to;
        closeModal();
        switchView('search');
        applySearchFilters();
      });
    });

    $('modalBody').querySelectorAll('[data-remove-quick]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.savedQuickRoutes.splice(Number(btn.dataset.removeQuick), 1);
        localStorage.setItem(STORAGE_KEYS.QUICK_ROUTES, JSON.stringify(state.savedQuickRoutes));
        openQuickSearchModal();
      });
    });

    $('addQuickRouteForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const from = $('quickFromInput').value.trim();
      const to = $('quickToInput').value.trim();
      if (!from || !to) return;
      state.savedQuickRoutes.unshift({ from, to, label: `${from} → ${to}` });
      localStorage.setItem(STORAGE_KEYS.QUICK_ROUTES, JSON.stringify(state.savedQuickRoutes));
      $('fromInput').value = from;
      $('toInput').value = to;
      closeModal();
      switchView('search');
      applySearchFilters();
      showToast(`Saved quick route: ${from} → ${to}`);
    });
  }

  // Guide Videos Modal
  function openGuidesModal() {
    openModal(
      'Guide Videos — Let\'s Learn Together',
      `
      <div class="guide-card">
        <h4>1. Purulia Bus Stand &amp; Ranchi More Boarding Guide</h4>
        <p class="muted-text" style="margin-bottom:8px;">
          SBSTC &amp; Kolkata-bound AC buses depart primarily from Purulia Main Bus Stand (Bays 1–4). Ranchi, Jhalda, and Ayodhya Hills buses also pick up passengers at Ranchi More &amp; Station More.
        </p>
        <span class="badge">Duration: 2:30 min</span>
      </div>
      <div class="guide-card">
        <h4>2. How to Check Timetables From &amp; To Purulia</h4>
        <p class="muted-text" style="margin-bottom:8px;">
          Use the <strong>⇄ Swap</strong> button to flip between departing Purulia and returning to Purulia. Tap <strong>Timetable</strong> on any bus card to view intermediate stop times (Hura, Bankura, Raghunathpur, Jhalda, etc.).
        </p>
        <span class="badge">Duration: 1:45 min</span>
      </div>
      <div class="guide-card">
        <h4>3. Ayodhya Hills &amp; Weekend Tourist Bus Tips</h4>
        <p class="muted-text" style="margin-bottom:8px;">
          Morning shuttles leave Purulia Station More around 09:30 AM via Arsha &amp; Sirkabad. Always check return down-shuttle timings before 3:45 PM.
        </p>
        <span class="badge">Duration: 3:10 min</span>
      </div>
      `
    );
  }

  // Suggestions Modal
  function openSuggestionsModal() {
    openModal(
      'Your Suggestions — Help Us Improve',
      `
      <p class="muted-text" style="margin-bottom:12px;">
        Notice a changed bus timing, missing route, or fare update for Purulia? Save a note below (stored locally in this browser on static GitHub Pages hosting).
      </p>
      <form id="suggestionForm" class="stack-form">
        <label>
          <span>Your Name (optional)</span>
          <input id="sugName" type="text" placeholder="e.g. Subhajit Mahato" />
        </label>
        <label>
          <span>Phone / Email (optional)</span>
          <input id="sugContact" type="text" placeholder="Optional contact for follow-up" />
        </label>
        <label>
          <span>Route / Bus Name</span>
          <input id="sugRoute" type="text" placeholder="e.g. Purulia – Asansol 07:15 AM" />
        </label>
        <label>
          <span>Your Suggestion or Timing Correction *</span>
          <textarea id="sugMessage" rows="4" required placeholder="Write details here..."></textarea>
        </label>
        <button type="submit" class="search-primary-btn full-width">Submit Suggestion</button>
      </form>
      `
    );

    $('suggestionForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const message = $('sugMessage').value.trim();
      if (!message) {
        showToast('Please write your suggestion or message');
        return;
      }
      const list = loadSuggestionsFromLocal();
      const nextId = list.reduce((max, item) => Math.max(max, Number(item.id || 0)), 0) + 1;
      list.unshift({
        id: nextId,
        name: $('sugName').value.trim() || 'Anonymous',
        contact: $('sugContact').value.trim(),
        route_hint: $('sugRoute').value.trim(),
        message,
        status: 'New',
        created_at: new Date().toLocaleString()
      });
      saveSuggestionsToLocal(list);
      closeModal();
      showToast('Thank you! Your suggestion has been saved locally.');
      if (state.admin) loadAdminSuggestions();
    });
  }

  // Routes View: Full Timetable Table
  function renderTimetableTable() {
    const query = ($('routesSearchInput').value || '').trim().toLowerCase();
    const dir = $('routesDirFilter').value;
    const type = $('routesTypeFilter').value;
    const sortBy = $('routesSortSelect').value;

    let rows = [...state.buses].filter((b) => {
      if (dir === 'from_purulia' && !String(b.origin || '').toLowerCase().includes('purulia')) return false;
      if (dir === 'to_purulia' && !String(b.destination || '').toLowerCase().includes('purulia')) return false;
      if (type !== 'All' && b.bus_type !== type) return false;
      if (query) {
        const hay = `${b.bus_name} ${b.bus_number} ${b.origin} ${b.destination} ${b.via} ${b.operator}`.toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    });

    if (sortBy === 'fare_asc') rows.sort((a, b) => Number(a.fare) - Number(b.fare));
    else if (sortBy === 'fare_desc') rows.sort((a, b) => Number(b.fare) - Number(a.fare));
    else rows.sort((a, b) => String(a.departure_time).localeCompare(String(b.departure_time)));

    const tbody = $('timetableBody');
    if (rows.length === 0) {
      tbody.innerHTML = `<tr><td colspan="8" style="text-align:center;color:var(--muted);">No timetable entries match your filters.</td></tr>`;
      return;
    }

    tbody.innerHTML = rows
      .map(
        (b) => `
        <tr>
          <td>
            <strong>${formatTime12(b.departure_time)}</strong><br/>
            <span class="muted-text">Arr ${formatTime12(b.arrival_time)}</span>
          </td>
          <td>
            <strong>${escapeHtml(b.bus_name)}</strong><br/>
            <span class="muted-text">${escapeHtml(b.operator)} ${b.bus_number ? `• ${escapeHtml(b.bus_number)}` : ''}</span>
          </td>
          <td>
            <strong>${escapeHtml(b.origin)} → ${escapeHtml(b.destination)}</strong><br/>
            <span class="muted-text">${b.via ? `Via ${escapeHtml(b.via)}` : 'Direct'}</span>
          </td>
          <td>${escapeHtml(b.bus_type)}</td>
          <td><strong>₹${escapeHtml(b.fare)}</strong></td>
          <td>${escapeHtml(b.days_of_week)}</td>
          <td><span class="badge ${statusClass(b.status)}">${escapeHtml(b.status)}</span></td>
          <td>
            <div class="btn-group">
              <button type="button" class="outline-btn" data-view-stops="${b.id}">Stops</button>
              ${
                state.admin
                  ? `<button type="button" class="outline-btn" data-edit-bus="${b.id}">Edit</button>`
                  : ''
              }
            </div>
          </td>
        </tr>
      `
      )
      .join('');
  }

  // Account & Admin Dashboard
  function renderAccountView() {
    const isAdmin = Boolean(state.admin);
    $('adminLoginCard').classList.toggle('hidden', isAdmin);
    $('adminDashboard').classList.toggle('hidden', !isAdmin);

    if (isAdmin) {
      $('adminDisplayName').textContent = state.admin.display_name || state.admin.username;
      renderAdminDashboard();
      loadAdminSuggestions();
    }
  }

  function renderAdminDashboard() {
    const total = state.buses.length;
    const fromP = state.buses.filter((b) => String(b.origin || '').toLowerCase().includes('purulia')).length;
    const toP = state.buses.filter((b) => String(b.destination || '').toLowerCase().includes('purulia')).length;
    const running = state.buses.filter((b) => b.status === 'Running').length;

    $('adminStatsRow').innerHTML = `
      <div class="stat-card"><strong>${total}</strong><span>Total Bus Services</span></div>
      <div class="stat-card"><strong>${fromP}</strong><span>Departing Purulia</span></div>
      <div class="stat-card"><strong>${toP}</strong><span>Arriving Purulia</span></div>
      <div class="stat-card"><strong>${running}</strong><span>Currently Running</span></div>
    `;

    const filter = ($('adminBusFilter').value || '').trim().toLowerCase();
    const list = state.buses.filter((b) => {
      if (!filter) return true;
      return `${b.bus_name} ${b.bus_number} ${b.origin} ${b.destination} ${b.via}`
        .toLowerCase()
        .includes(filter);
    });

    $('adminBusList').innerHTML = list
      .map(
        (b) => `
        <div class="admin-bus-item">
          <div>
            <strong>${escapeHtml(b.bus_name)}</strong>
            <span class="badge ${statusClass(b.status)}" style="margin-left:6px;">${escapeHtml(b.status)}</span>
            <div class="muted-text">
              ${escapeHtml(b.origin)} → ${escapeHtml(b.destination)} &bull;
              ${formatTime12(b.departure_time)} – ${formatTime12(b.arrival_time)} &bull;
              ₹${escapeHtml(b.fare)} &bull; ${escapeHtml(b.bus_type)}
            </div>
            ${b.live_location ? `<div class="muted-text">📍 ${escapeHtml(b.live_location)}</div>` : ''}
          </div>
          <div class="btn-group">
            <button type="button" class="outline-btn" data-quick-status="${b.id}">Update Status</button>
            <button type="button" class="outline-btn" data-edit-bus="${b.id}">Modify</button>
            <button type="button" class="outline-btn danger" data-delete-bus="${b.id}">Delete</button>
          </div>
        </div>
      `
      )
      .join('');
  }

  function loadAdminSuggestions() {
    if (!state.admin) return;
    state.suggestions = loadSuggestionsFromLocal();
    const newCount = state.suggestions.filter((s) => s.status === 'New').length;
    $('suggestionCountBadge').textContent = newCount;

    if (state.suggestions.length === 0) {
      $('adminSuggestionsList').innerHTML = '<p class="muted-text">No suggestions submitted yet.</p>';
      return;
    }

    $('adminSuggestionsList').innerHTML = state.suggestions
      .map(
        (s) => `
        <div class="suggestion-item">
          <div>
            <strong>${escapeHtml(s.name)}</strong>
            <span class="badge" style="margin-left:6px;">${escapeHtml(s.status)}</span>
            ${s.route_hint ? `<div class="muted-text">Route: ${escapeHtml(s.route_hint)}</div>` : ''}
            <p style="margin:6px 0 4px;">${escapeHtml(s.message)}</p>
            <div class="muted-text">${escapeHtml(s.contact || 'No contact')} &bull; ${escapeHtml(s.created_at)}</div>
          </div>
          <div class="btn-group">
            ${
              s.status === 'New'
                ? `<button type="button" class="outline-btn" data-mark-sug="${s.id}">Mark Reviewed</button>`
                : ''
            }
            <button type="button" class="outline-btn danger" data-del-sug="${s.id}">Delete</button>
          </div>
        </div>
      `
      )
      .join('');
  }

  // Admin: Insert / Modify Bus Modal
  function openBusEditorModal(busId = null) {
    const existing = busId ? state.buses.find((b) => b.id === Number(busId)) : null;
    const stops =
      existing && existing.stops && existing.stops.length
        ? existing.stops
        : [
            { stop: existing ? existing.origin : 'Purulia Bus Stand', arrival: existing ? existing.departure_time : '06:00', departure: existing ? existing.departure_time : '06:00', fare: 0 },
            { stop: existing ? existing.destination : '', arrival: existing ? existing.arrival_time : '09:00', departure: existing ? existing.arrival_time : '09:00', fare: existing ? existing.fare : 100 }
          ];

    const busTypes = ['Non-AC Express', 'AC Seater', 'AC Sleeper', 'Ordinary / Local', 'Mini Bus'];
    const statuses = ['On Time', 'Running', 'Scheduled', 'Delayed', 'Cancelled'];

    openModal(
      existing ? `Modify Bus: ${existing.bus_name}` : 'Insert New Bus & Timetable',
      `
      <form id="busEditorForm" class="stack-form">
        <div class="bus-form-grid">
          <label class="span-2">
            <span>Bus Service Name *</span>
            <input id="edBusName" type="text" required value="${escapeHtml(existing?.bus_name || '')}" placeholder="e.g. Purulia–Kolkata Morning Express" />
          </label>
          <label>
            <span>Bus Number</span>
            <input id="edBusNumber" type="text" value="${escapeHtml(existing?.bus_number || '')}" placeholder="e.g. WB-55-A-1234" />
          </label>
          <label>
            <span>Operator</span>
            <input id="edOperator" type="text" value="${escapeHtml(existing?.operator || 'Private')}" placeholder="SBSTC / Private / NBSTC" />
          </label>
          <label>
            <span>Bus Type *</span>
            <select id="edBusType" required>
              ${busTypes
                .map(
                  (t) =>
                    `<option value="${escapeHtml(t)}" ${
                      existing?.bus_type === t ? 'selected' : ''
                    }>${escapeHtml(t)}</option>`
                )
                .join('')}
            </select>
          </label>
          <label>
            <span>Status</span>
            <select id="edStatus">
              ${statuses
                .map(
                  (st) =>
                    `<option value="${escapeHtml(st)}" ${
                      existing?.status === st ? 'selected' : ''
                    }>${escapeHtml(st)}</option>`
                )
                .join('')}
            </select>
          </label>
          <label>
            <span>Origin (From) *</span>
            <input id="edOrigin" type="text" required value="${escapeHtml(existing?.origin || 'Purulia')}" />
          </label>
          <label>
            <span>Destination (To) *</span>
            <input id="edDestination" type="text" required value="${escapeHtml(existing?.destination || '')}" placeholder="e.g. Bankura" />
          </label>
          <label>
            <span>Departure Time (24h) *</span>
            <input id="edDepTime" type="time" required value="${escapeHtml(existing?.departure_time || '07:00')}" />
          </label>
          <label>
            <span>Arrival Time (24h) *</span>
            <input id="edArrTime" type="time" required value="${escapeHtml(existing?.arrival_time || '10:00')}" />
          </label>
          <label>
            <span>Duration</span>
            <input id="edDuration" type="text" value="${escapeHtml(existing?.duration || '')}" placeholder="e.g. 3h 00m" />
          </label>
          <label>
            <span>Full Fare (₹)</span>
            <input id="edFare" type="number" min="0" value="${escapeHtml(existing?.fare ?? 100)}" />
          </label>
          <label>
            <span>Operating Days</span>
            <input id="edDays" type="text" value="${escapeHtml(existing?.days_of_week || 'Daily')}" placeholder="Daily or Mon,Wed,Fri" />
          </label>
          <label>
            <span>Contact / Helpline</span>
            <input id="edContact" type="text" value="${escapeHtml(existing?.contact_number || '')}" placeholder="Phone number" />
          </label>
          <label class="span-2">
            <span>Via Stops (comma-separated)</span>
            <input id="edVia" type="text" value="${escapeHtml(existing?.via || '')}" placeholder="e.g. Hura, Bankura, Durgapur" />
          </label>
          <label class="span-2">
            <span>Live Location / Status Note</span>
            <input id="edLiveLoc" type="text" value="${escapeHtml(existing?.live_location || '')}" placeholder="e.g. Departed Purulia Stand Bay 2" />
          </label>
        </div>

        <div class="stops-editor">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
            <strong>Stop-by-Stop Timetable</strong>
            <button type="button" id="addStopRowBtn" class="outline-btn">+ Add Stop</button>
          </div>
          <div id="stopsContainer"></div>
        </div>

        <button type="submit" class="search-primary-btn full-width">
          ${existing ? 'Save Changes' : 'Insert Bus Service'}
        </button>
      </form>
      `
    );

    const stopsContainer = $('stopsContainer');
    function appendStopRow(s = { stop: '', arrival: '', departure: '', fare: 0 }) {
      const div = document.createElement('div');
      div.className = 'stop-edit-row';
      div.innerHTML = `
        <input type="text" class="st-name" placeholder="Stop name" value="${escapeHtml(s.stop || '')}" required />
        <input type="time" class="st-arr" title="Arrival" value="${escapeHtml(s.arrival || '')}" />
        <input type="time" class="st-dep" title="Departure" value="${escapeHtml(s.departure || '')}" />
        <input type="number" class="st-fare" min="0" placeholder="₹" value="${escapeHtml(s.fare ?? 0)}" />
        <button type="button" class="outline-btn danger remove-stop-btn">&times;</button>
      `;
      div.querySelector('.remove-stop-btn').addEventListener('click', () => div.remove());
      stopsContainer.appendChild(div);
    }

    stops.forEach(appendStopRow);
    $('addStopRowBtn').addEventListener('click', () => appendStopRow());

    $('busEditorForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const collectedStops = Array.from(stopsContainer.querySelectorAll('.stop-edit-row'))
        .map((row) => ({
          stop: row.querySelector('.st-name').value.trim(),
          arrival: row.querySelector('.st-arr').value,
          departure: row.querySelector('.st-dep').value || row.querySelector('.st-arr').value,
          fare: Number(row.querySelector('.st-fare').value || 0)
        }))
        .filter((s) => s.stop);

      const payload = {
        bus_name: $('edBusName').value.trim(),
        bus_number: $('edBusNumber').value.trim(),
        operator: $('edOperator').value.trim() || 'Private',
        bus_type: $('edBusType').value,
        status: $('edStatus').value,
        origin: $('edOrigin').value.trim(),
        destination: $('edDestination').value.trim(),
        departure_time: $('edDepTime').value,
        arrival_time: $('edArrTime').value,
        duration: $('edDuration').value.trim(),
        fare: Number($('edFare').value || 0),
        days_of_week: $('edDays').value.trim() || 'Daily',
        contact_number: $('edContact').value.trim(),
        via: $('edVia').value.trim(),
        live_location: $('edLiveLoc').value.trim(),
        stops: collectedStops,
        updated_at: new Date().toISOString()
      };

      if (existing) {
        Object.assign(existing, payload);
        showToast('Bus timetable updated locally! Use Export JSON to save permanently.');
      } else {
        const nextId = state.buses.reduce((max, b) => Math.max(max, Number(b.id || 0)), 0) + 1;
        state.buses.push({
          id: nextId,
          ...payload,
          created_at: new Date().toISOString()
        });
        showToast('New bus service added locally! Use Export JSON to save permanently.');
      }

      saveBusesToLocal(state.buses);
      closeModal();
      loadLocations();
      applySearchFilters();
      renderTimetableTable();
      if (state.admin) renderAdminDashboard();
    });
  }

  function openQuickStatusModal(busId) {
    const bus = state.buses.find((b) => b.id === Number(busId));
    if (!bus) return;
    const statuses = ['On Time', 'Running', 'Scheduled', 'Delayed', 'Cancelled'];
    openModal(
      `Quick Status: ${bus.bus_name}`,
      `
      <form id="quickStatusForm" class="stack-form">
        <label>
          <span>Service Status</span>
          <select id="qsStatus">
            ${statuses
              .map(
                (st) =>
                  `<option value="${escapeHtml(st)}" ${bus.status === st ? 'selected' : ''}>${escapeHtml(st)}</option>`
              )
              .join('')}
          </select>
        </label>
        <label>
          <span>Live Location / Stand Note</span>
          <input id="qsLocation" type="text" value="${escapeHtml(bus.live_location || '')}" placeholder="e.g. Crossed Hura Stand" />
        </label>
        <button type="submit" class="search-primary-btn full-width">Update Live Status</button>
      </form>
      `
    );

    $('quickStatusForm').addEventListener('submit', (e) => {
      e.preventDefault();
      bus.status = $('qsStatus').value;
      bus.live_location = $('qsLocation').value.trim();
      bus.updated_at = new Date().toISOString();
      saveBusesToLocal(state.buses);
      closeModal();
      showToast('Live bus status updated locally!');
      applySearchFilters();
      renderTimetableTable();
      if (state.admin) renderAdminDashboard();
    });
  }

  function openChangePasswordModal() {
    openModal(
      'Change Admin Password',
      `
      <form id="changePassForm" class="stack-form">
        <label>
          <span>Current Password</span>
          <input id="cpCurrent" type="password" required />
        </label>
        <label>
          <span>New Password (min 6 chars)</span>
          <input id="cpNew" type="password" minlength="6" required />
        </label>
        <button type="submit" class="search-primary-btn full-width">Update Password</button>
      </form>
      `
    );

    $('changePassForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const creds = await getAdminCreds();
      const currentHash = await hashText($('cpCurrent').value);
      if (currentHash !== creds.passwordHash) {
        showToast('Current password is incorrect');
        return;
      }
      const nextPass = $('cpNew').value;
      if (nextPass.length < 6) {
        showToast('New password must be at least 6 characters');
        return;
      }
      creds.passwordHash = await hashText(nextPass);
      localStorage.setItem(STORAGE_KEYS.ADMIN_CREDS, JSON.stringify(creds));
      closeModal();
      showToast('Admin password updated in this browser!');
    });
  }

  function handleDeleteBus(busId) {
    const bus = state.buses.find((b) => b.id === Number(busId));
    if (!bus) return;
    if (!window.confirm(`Delete "${bus.bus_name}" (${bus.origin} → ${bus.destination})?`)) return;
    state.buses = state.buses.filter((b) => b.id !== Number(busId));
    saveBusesToLocal(state.buses);
    showToast('Bus service deleted locally.');
    loadLocations();
    applySearchFilters();
    renderTimetableTable();
    if (state.admin) renderAdminDashboard();
  }

  function exportBusesJson() {
    const json = JSON.stringify(state.buses, null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'buses.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast('Downloaded buses.json — replace data/buses.json in your repo to publish.');
  }

  function resetLocalData() {
    if (!window.confirm('Reset all local browser edits and reload original data/buses.json?')) return;
    localStorage.removeItem(STORAGE_KEYS.BUSES);
    state.buses = [...state.defaultBuses];
    loadLocations();
    applySearchFilters();
    renderTimetableTable();
    if (state.admin) renderAdminDashboard();
    showToast('Reset to original buses.json data.');
  }

  // Event Wiring
  function bindEvents() {
    $('searchForm').addEventListener('submit', (e) => {
      e.preventDefault();
      applySearchFilters();
    });

    $('swapBtn').addEventListener('click', () => {
      const f = $('fromInput').value;
      $('fromInput').value = $('toInput').value;
      $('toInput').value = f;
      applySearchFilters();
    });

    $('resetSearchBtn').addEventListener('click', () => {
      $('fromInput').value = '';
      $('toInput').value = '';
      $('busTypeSelect').value = 'All';
      state.quickDirection = 'all';
      document.querySelectorAll('.filter-chip').forEach((c) => {
        c.classList.toggle('active', c.dataset.dir === 'all');
      });
      applySearchFilters();
    });

    $('hubSelector').addEventListener('change', (e) => {
      const val = e.target.value;
      if (val === 'from_purulia') {
        $('fromInput').value = 'Purulia';
        $('toInput').value = '';
        state.quickDirection = 'from_purulia';
      } else if (val === 'to_purulia') {
        $('fromInput').value = '';
        $('toInput').value = 'Purulia';
        state.quickDirection = 'to_purulia';
      } else if (val === 'Purulia') {
        $('fromInput').value = 'Purulia';
        $('toInput').value = '';
        state.quickDirection = 'all';
      } else {
        $('fromInput').value = '';
        $('toInput').value = '';
        state.quickDirection = 'all';
      }
      document.querySelectorAll('.filter-chip').forEach((c) => {
        c.classList.toggle('active', c.dataset.dir === state.quickDirection);
      });
      switchView('search');
      applySearchFilters();
    });

    document.querySelectorAll('.filter-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        state.quickDirection = chip.dataset.dir;
        document.querySelectorAll('.filter-chip').forEach((c) => c.classList.remove('active'));
        chip.classList.add('active');
        if (state.quickDirection === 'from_purulia' && !$('fromInput').value) {
          $('fromInput').value = 'Purulia';
        }
        applySearchFilters();
      });
    });

    $('cardTrackLive').addEventListener('click', () => openLiveTrackerModal());
    $('cardAddRoute').addEventListener('click', openQuickSearchModal);
    $('cardGuideVideos').addEventListener('click', openGuidesModal);
    $('cardSuggestions').addEventListener('click', openSuggestionsModal);

    document.querySelectorAll('[data-nav]').forEach((btn) => {
      btn.addEventListener('click', () => switchView(btn.dataset.nav));
    });
    $('menuToggleBtn').addEventListener('click', openDrawer);
    $('closeDrawerBtn').addEventListener('click', closeDrawer);
    $('drawerBackdrop').addEventListener('click', closeDrawer);

    document.querySelectorAll('[data-action]').forEach((btn) => {
      btn.addEventListener('click', () => {
        closeDrawer();
        const act = btn.dataset.action;
        if (act === 'open-tracker') openLiveTrackerModal();
        else if (act === 'open-quick-search') openQuickSearchModal();
        else if (act === 'open-guides') openGuidesModal();
        else if (act === 'open-suggestions') openSuggestionsModal();
      });
    });

    ['routesSearchInput', 'routesDirFilter', 'routesTypeFilter', 'routesSortSelect'].forEach((id) => {
      $(id).addEventListener('input', renderTimetableTable);
      $(id).addEventListener('change', renderTimetableTable);
    });
    $('printTimetableBtn').addEventListener('click', () => window.print());
    $('routesAdminAddBtn').addEventListener('click', () => openBusEditorModal(null));

    $('modalCloseBtn').addEventListener('click', closeModal);
    $('modalOverlay').addEventListener('click', (e) => {
      if (e.target === $('modalOverlay')) closeModal();
    });

    document.body.addEventListener('click', (e) => {
      const viewStops = e.target.closest('[data-view-stops]');
      if (viewStops) return openStopTimetableModal(viewStops.dataset.viewStops);

      const trackBus = e.target.closest('[data-track-bus]');
      if (trackBus) return openLiveTrackerModal(trackBus.dataset.trackBus);

      const editBus = e.target.closest('[data-edit-bus]');
      if (editBus) return openBusEditorModal(editBus.dataset.editBus);

      const delBus = e.target.closest('[data-delete-bus]');
      if (delBus) return handleDeleteBus(delBus.dataset.deleteBus);

      const qsBtn = e.target.closest('[data-quick-status]');
      if (qsBtn) return openQuickStatusModal(qsBtn.dataset.quickStatus);

      const markSug = e.target.closest('[data-mark-sug]');
      if (markSug) {
        const list = loadSuggestionsFromLocal();
        const item = list.find((s) => s.id === Number(markSug.dataset.markSug));
        if (item) {
          item.status = 'Reviewed';
          saveSuggestionsToLocal(list);
          showToast('Suggestion marked as Reviewed');
          loadAdminSuggestions();
        }
        return;
      }

      const delSug = e.target.closest('[data-del-sug]');
      if (delSug) {
        const list = loadSuggestionsFromLocal().filter((s) => s.id !== Number(delSug.dataset.delSug));
        saveSuggestionsToLocal(list);
        showToast('Suggestion removed');
        return loadAdminSuggestions();
      }
    });

    $('adminLoginForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      $('loginError').classList.add('hidden');
      const username = $('loginUsername').value.trim();
      const password = $('loginPassword').value;
      const creds = await getAdminCreds();
      const enteredHash = await hashText(password);

      if (username !== creds.username || enteredHash !== creds.passwordHash) {
        $('loginError').textContent = 'Invalid username or password';
        $('loginError').classList.remove('hidden');
        return;
      }

      localStorage.setItem(
        STORAGE_KEYS.ADMIN_SESSION,
        JSON.stringify({ expiresAt: Date.now() + 7 * 24 * 60 * 60 * 1000 })
      );
      state.admin = {
        id: creds.id,
        username: creds.username,
        display_name: creds.display_name
      };
      $('loginPassword').value = '';
      updateAdminUiState();
      applySearchFilters();
      renderTimetableTable();
      showToast('Signed in as Admin');
    });

    $('adminLogoutBtn').addEventListener('click', () => {
      localStorage.removeItem(STORAGE_KEYS.ADMIN_SESSION);
      state.admin = null;
      updateAdminUiState();
      applySearchFilters();
      renderTimetableTable();
      showToast('Signed out');
    });

    $('openNewBusModalBtn').addEventListener('click', () => openBusEditorModal(null));
    $('exportBusesJsonBtn').addEventListener('click', exportBusesJson);
    $('resetLocalDataBtn').addEventListener('click', resetLocalData);
    $('changePassBtn').addEventListener('click', openChangePasswordModal);
    $('adminBusFilter').addEventListener('input', renderAdminDashboard);

    document.querySelectorAll('.admin-tab').forEach((tab) => {
      tab.addEventListener('click', () => {
        document.querySelectorAll('.admin-tab').forEach((t) => t.classList.remove('active'));
        tab.classList.add('active');
        const target = tab.dataset.adminTab;
        $('adminTabBuses').classList.toggle('hidden', target !== 'buses');
        $('adminTabSuggestions').classList.toggle('hidden', target !== 'suggestions');
      });
    });
  }

  async function init() {
    setGreeting();
    bindEvents();
    await checkAdminSession();
    await loadAllBuses();
  }

  init().catch((err) => {
    console.error('Init failed:', err);
    showToast('Failed to load Purulia Bus data');
  });
})();

'use strict';

(() => {
  const {
    $,
    GAMES,
    DEFAULT_PRIZES,
    esc,
    uuid,
    setStatus,
    show,
    formatDate,
    formatTime,
    randomPin,
    getAuth,
    setAuth,
    rawAuth,
    rpc,
    list,
    allRows,
    fetchPublicPrizes,
    linkFor,
    copyText,
    getRealtimeClient,
    isSameDayVN,
    configured
  } = window.SHD;

  let tickets = [];
  let results = [];
  let prizes = [];
  let draftPrizes = [];
  let dirtyPrizes = false;
  let activeView = 'overview';
  let loading = false;
  let firstLoaded = false;
  let pollTimer = null;
  let realtimeChannel = null;
  let currentPage = 1;
  const revealedPins = new Set();

  // ========================================================================
  // CONNECTION CHECK ON LOGIN SCREEN
  // ========================================================================
  async function checkLoginConnection() {
    const pill = $('loginConnPill');
    if (!pill) return;
    if (!configured) {
      pill.className = 'conn-pill err';
      pill.textContent = 'Chưa cấu hình config.js';
      return;
    }
    try {
      await fetchPublicPrizes();
      pill.className = 'conn-pill ok';
      pill.textContent = 'Đã kết nối Supabase';
    } catch (err) {
      pill.className = 'conn-pill err';
      pill.textContent = err.message.includes('setup.sql')
        ? 'Chưa chạy supabase/setup.sql'
        : 'Lỗi kết nối Supabase';
    }
  }

  // ========================================================================
  // SIDEBAR NAVIGATION & MOBILE DRAWER
  // ========================================================================
  function setSidebarOpen(open) {
    $('adminSidebar')?.classList.toggle('open', open);
    $('sidebarBackdrop')?.classList.toggle('open', open);
  }

  $('sidebarToggleBtn')?.addEventListener('click', () => {
    setSidebarOpen(!$('adminSidebar')?.classList.contains('open'));
  });
  $('sidebarBackdrop')?.addEventListener('click', () => setSidebarOpen(false));

  function switchView(view) {
    activeView = view;
    document.querySelectorAll('.admin-view').forEach((sec) => {
      sec.hidden = sec.id !== `view-${view}`;
    });
    document.querySelectorAll('[data-view]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.view === view);
    });
    setSidebarOpen(false);
  }

  document.querySelectorAll('[data-view]').forEach((btn) => {
    btn.addEventListener('click', () => switchView(btn.dataset.view));
  });
  document.querySelectorAll('[data-jump-view]').forEach((btn) => {
    btn.addEventListener('click', () => switchView(btn.dataset.jumpView));
  });
  $('pendingNotifyBtn')?.addEventListener('click', () => switchView('deliveries'));

  // ========================================================================
  // PASSWORD VISIBILITY & ADMIN AUTH
  // ========================================================================
  $('toggleAdminPwd')?.addEventListener('click', () => {
    const inp = $('adminPassword');
    const isText = inp.type === 'text';
    inp.type = isText ? 'password' : 'text';
    $('toggleAdminPwd').textContent = isText ? '👁' : '🙈';
  });

  async function enterDashboard() {
    show('adminLoginShell', false);
    show('dashboardShell', true);

    const session = getAuth();
    const email = session?.user?.email || 'Quản trị viên';
    if ($('adminIdentityPill')) $('adminIdentityPill').textContent = email;

    await refreshData();
    setupRealtime();
    clearInterval(pollTimer);
    pollTimer = setInterval(refreshData, 10000);
  }

  function exitDashboard() {
    clearInterval(pollTimer);
    if (realtimeChannel) {
      realtimeChannel.unsubscribe();
      realtimeChannel = null;
    }
    setAuth(null);
    show('dashboardShell', false);
    show('adminLoginShell', true);
    checkLoginConnection();
  }

  $('adminLoginForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('adminLoginBtn');
    const email = $('adminEmail').value.trim();
    const password = $('adminPassword').value;
    if (!email || !password) {
      setStatus('authStatus', 'Vui lòng nhập đầy đủ Email và Mật khẩu.', 'err');
      return;
    }
    btn.disabled = true;
    setStatus('authStatus', 'Đang đăng nhập và kiểm tra quyền quản trị…', 'info');
    try {
      const session = await rawAuth('password', { email, password });
      setAuth(session);
      const isAdmin = await rpc('is_admin', {}, true);
      if (!isAdmin) {
        throw new Error('Tài khoản này chưa được cấp quyền quản trị trong bảng shd_admins.');
      }
      $('adminPassword').value = '';
      setStatus('authStatus', '');
      await enterDashboard();
    } catch (err) {
      setAuth(null);
      setStatus('authStatus', err.message, 'err');
    } finally {
      btn.disabled = false;
    }
  });

  $('logoutBtn')?.addEventListener('click', exitDashboard);

  // ========================================================================
  // REALTIME & DATA REFRESH
  // ========================================================================
  function setSyncIndicators(ok, modeText = '') {
    const pill = $('topSyncPill');
    const badge = $('syncDbBadge');
    if (ok) {
      if (pill) {
        pill.className = 'conn-pill ok';
        pill.textContent = modeText || 'Đã đồng bộ Supabase';
      }
      if (badge) {
        badge.className = 'badge badge-green';
        badge.textContent = 'Đã kết nối';
      }
    } else {
      if (pill) {
        pill.className = 'conn-pill err';
        pill.textContent = modeText || 'Lỗi đồng bộ';
      }
      if (badge) {
        badge.className = 'badge badge-red';
        badge.textContent = 'Mất kết nối';
      }
    }
  }

  function setupRealtime() {
    const session = getAuth();
    const rt = getRealtimeClient(session?.access_token);
    if (!rt) {
      if ($('syncChannelMode')) $('syncChannelMode').textContent = 'Polling mỗi 10 giây';
      return;
    }
    if (realtimeChannel) {
      realtimeChannel.unsubscribe();
    }
    realtimeChannel = rt
      .channel('shd-admin-live')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'shd_tickets' }, () => refreshData())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'shd_results' }, () => refreshData())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'shd_settings' }, () => refreshData())
      .subscribe((status) => {
        if ($('syncChannelMode')) {
          $('syncChannelMode').textContent =
            status === 'SUBSCRIBED' ? 'Supabase Realtime (Live)' : 'Polling dự phòng (10s)';
        }
        if (status === 'SUBSCRIBED') {
          setSyncIndicators(true, 'Supabase Realtime');
        }
      });
  }

  function showAdminAlert(msg, type = 'info') {
    const box = $('adminAlert');
    if (!box) return;
    if (!msg) {
      box.hidden = true;
      return;
    }
    box.className = `alert-banner ${type}`;
    box.textContent = msg;
    box.hidden = false;
  }

  async function refreshData() {
    if (loading) return;
    loading = true;
    try {
      const prevResultIds = new Set(results.map((r) => r.id));
      const [tRows, rRows, sRows] = await Promise.all([
        allRows('tickets', 'select=*&order=created_at.desc,id.desc'),
        allRows('results', 'select=*&order=created_at.desc,id.desc'),
        list('settings', 'select=prizes,updated_at&id=eq.1')
      ]);

      tickets = tRows || [];
      results = rRows || [];
      prizes = sRows?.[0]?.prizes || [];

      if (!prizes.length) {
        throw new Error('Chưa có dữ liệu cấu hình phần thưởng hoặc tài khoản không có quyền admin.');
      }

      if (!dirtyPrizes) {
        draftPrizes = structuredClone(prizes);
        renderPrizeEditor();
      }

      if (firstLoaded && results.some((r) => !prevResultIds.has(r.id))) {
        showAdminAlert('🔔 Có kết quả lượt chơi mới từ khách hàng vừa được ghi nhận!', 'info');
      } else if ($('adminAlert')?.classList.contains('err')) {
        showAdminAlert('');
      }

      firstLoaded = true;
      const nowStr = formatTime();
      if ($('lastSyncText')) $('lastSyncText').textContent = `Đồng bộ gần nhất: ${nowStr}`;
      if ($('syncTicketsTime')) $('syncTicketsTime').textContent = nowStr;
      if ($('syncResultsTime')) $('syncResultsTime').textContent = nowStr;
      setSyncIndicators(true);

      renderAllViews();
    } catch (err) {
      setSyncIndicators(false, 'Đồng bộ thất bại');
      showAdminAlert(`Lỗi đồng bộ Supabase: ${err.message}`, 'err');
    } finally {
      loading = false;
    }
  }

  $('refreshBtn')?.addEventListener('click', refreshData);
  $('sidebarSyncBtn')?.addEventListener('click', refreshData);
  $('syncCardBtn')?.addEventListener('click', refreshData);

  // ========================================================================
  // CREATE TICKET MODAL
  // ========================================================================
  function openCreateModal() {
    if ($('newPinInput')) $('newPinInput').value = randomPin();
    setStatus('createTicketStatus', '');
    show('createTicketModal', true);
    $('newCustomerInput')?.focus();
  }

  function closeCreateModal() {
    show('createTicketModal', false);
  }

  ['openCreateTicketBtn', 'overviewCreateBtn', 'customersCreateBtn', 'ticketsCreateBtn'].forEach((id) => {
    $(id)?.addEventListener('click', openCreateModal);
  });
  $('closeCreateModal')?.addEventListener('click', closeCreateModal);
  $('createTicketModal')?.addEventListener('click', (e) => {
    if (e.target === $('createTicketModal')) closeCreateModal();
  });
  $('randomPinBtn')?.addEventListener('click', () => {
    $('newPinInput').value = randomPin();
  });

  $('createTicketForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const customerName = $('newCustomerInput').value.trim();
    const newPin = $('newPinInput').value.trim();
    const plays = Number($('newPlaysInput').value || 1);
    const note = $('newNoteInput').value.trim();
    const confirmed = $('confirmEligibleCheckbox').checked;

    if (!customerName) {
      setStatus('createTicketStatus', 'Vui lòng nhập tên khách hàng.', 'err');
      return;
    }
    if (!/^\d{4}$/.test(newPin)) {
      setStatus('createTicketStatus', 'Mã PIN phải gồm đúng 4 chữ số.', 'err');
      return;
    }
    if (!confirmed) {
      setStatus('createTicketStatus', 'Vui lòng xác nhận khách hàng đã mua đủ 8 lần.', 'err');
      return;
    }

    const btn = $('createTicketSubmitBtn');
    btn.disabled = true;
    setStatus('createTicketStatus', 'Đang tạo phiếu trên Supabase…', 'info');

    try {
      const created = await rpc(
        'create_ticket',
        { p_customer: customerName, p_pin: newPin, p_plays: plays, p_note: note },
        true
      );
      $('createTicketForm').reset();
      $('newPlaysInput').value = '1';
      $('newPinInput').value = randomPin();
      await refreshData();
      closeCreateModal();
      showAdminAlert(`✓ Đã cấp phiếu ${created.ticket_code || ''} cho khách hàng "${created.customer}" (PIN: ${created.pin}).`, 'info');
      await copyInvite(created);
    } catch (err) {
      setStatus('createTicketStatus', err.message, 'err');
    } finally {
      btn.disabled = false;
    }
  });

  async function copyInvite(t) {
    const msg =
      `🎉 Siêu thị Đăng tặng bạn ${t.initial_plays || 1} lượt chơi Mini Game!\n` +
      `Khách hàng: ${t.customer}\n` +
      (t.ticket_code ? `Mã phiếu: ${t.ticket_code}\n` : '') +
      `Mã PIN bảo mật: ${t.pin}\n` +
      `Link chơi ngay: ${linkFor(t)}\n` +
      `Chúc bạn may mắn!`;
    const ok = await copyText(msg);
    if (ok) {
      showAdminAlert(`📋 Đã sao chép tin nhắn & link mời cho "${t.customer}" (${t.ticket_code || 'phiếu'}).`, 'info');
    }
  }

  // ========================================================================
  // RENDERING KPIs, TABLES & SUMMARIES
  // ========================================================================
  function ticketStatusBadge(t) {
    if (t.revoked) return '<span class="badge badge-gray">Đã thu hồi</span>';
    if (t.remaining > 0) return '<span class="badge badge-green">● Đang hoạt động</span>';
    return '<span class="badge badge-red">Đã sử dụng</span>';
  }

  function pinCellHtml(t) {
    const shown = revealedPins.has(t.id);
    return `
      <span class="pin-mask">
        <span>${shown ? esc(t.pin) : '••••'}</span>
        <button class="btn btn-outline btn-sm" style="padding:3px 7px;font-size:11px;" type="button" data-toggle-pin="${t.id}" title="${shown ? 'Ẩn PIN' : 'Hiện PIN'}">
          ${shown ? '🙈' : '👁'}
        </button>
      </span>
    `;
  }

  function bindPinAndTicketActions(container) {
    if (!container) return;
    container.querySelectorAll('[data-toggle-pin]').forEach((btn) => {
      btn.onclick = () => {
        const id = btn.dataset.togglePin;
        if (revealedPins.has(id)) revealedPins.delete(id);
        else revealedPins.add(id);
        renderAllViews();
      };
    });
    container.querySelectorAll('[data-copy-ticket]').forEach((btn) => {
      btn.onclick = () => {
        const t = tickets.find((x) => x.id === btn.dataset.copyTicket);
        if (t) copyInvite(t);
      };
    });
    container.querySelectorAll('[data-revoke-ticket]').forEach((btn) => {
      btn.onclick = async () => {
        if (!window.confirm('Bạn có chắc muốn thu hồi phiếu này? Khách hàng sẽ không thể dùng phiếu này nữa.')) return;
        try {
          await rpc('revoke_ticket', { p_id: btn.dataset.revokeTicket }, true);
          await refreshData();
          showAdminAlert('Đã thu hồi phiếu thành công.', 'info');
        } catch (err) {
          showAdminAlert(err.message, 'err');
        }
      };
    });
  }

  function bindDeliverActions(container) {
    if (!container) return;
    container.querySelectorAll('[data-deliver]').forEach((btn) => {
      btn.onclick = async () => {
        const res = results.find((r) => r.id === btn.dataset.deliver);
        if (!res) return;
        const msg = res.delivered ? 'Bỏ xác nhận đã trao phần thưởng này?' : 'Xác nhận đã trao phần thưởng cho khách hàng?';
        if (!window.confirm(msg)) return;
        try {
          await rpc('deliver', { p_id: res.id, p_value: !res.delivered }, true);
          await refreshData();
        } catch (err) {
          showAdminAlert(err.message, 'err');
        }
      };
    });
  }

  function getFilteredTickets() {
    const q = ($('globalSearchInput')?.value || '').toLowerCase().trim();
    const statusFilter = $('ticketStatusFilter')?.value || 'all';
    const fromDate = $('ticketFromDate')?.value || '';
    const toDate = $('ticketToDate')?.value || '';

    return tickets.filter((t) => {
      if (statusFilter === 'active' && (t.revoked || t.remaining <= 0)) return false;
      if (statusFilter === 'used' && (t.revoked || t.remaining > 0)) return false;
      if (statusFilter === 'revoked' && !t.revoked) return false;

      if (q) {
        const hay = `${t.customer} ${t.ticket_code || ''} ${t.note || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (fromDate && t.created_at.slice(0, 10) < fromDate) return false;
      if (toDate && t.created_at.slice(0, 10) > toDate) return false;
      return true;
    });
  }

  function renderAllViews() {
    const uniqueCustomers = new Set(tickets.map((t) => t.customer.trim().toLowerCase())).size;
    const activeTickets = tickets.filter((t) => !t.revoked && t.remaining > 0);
    const totalRemainingPlays = activeTickets.reduce((sum, t) => sum + Number(t.remaining || 0), 0);
    const todayPlays = results.filter((r) => isSameDayVN(r.created_at)).length;
    const giftResults = results.filter((r) => r.kind === 'gift');
    const pendingGifts = giftResults.filter((r) => !r.delivered);

    $('kpiTickets').textContent = tickets.length.toLocaleString('vi-VN');
    $('kpiCustomersSub').textContent = `${uniqueCustomers.toLocaleString('vi-VN')} khách hàng`;
    $('kpiActive').textContent = activeTickets.length.toLocaleString('vi-VN');
    $('kpiPlaysLeftSub').textContent = `${totalRemainingPlays.toLocaleString('vi-VN')} lượt còn lại`;
    $('kpiTodayPlays').textContent = todayPlays.toLocaleString('vi-VN');
    $('kpiTotalPlaysSub').textContent = `Tổng ${results.length.toLocaleString('vi-VN')} lượt`;
    $('kpiPendingGifts').textContent = pendingGifts.length.toLocaleString('vi-VN');
    $('kpiTotalGiftsSub').textContent = `${giftResults.length.toLocaleString('vi-VN')} lượt trúng quà`;
    $('pendingGiftCount').textContent = pendingGifts.length.toLocaleString('vi-VN');

    // 1. Overview paginated tickets
    const filteredTickets = getFilteredTickets();
    const pageSize = Number($('ticketPageSize')?.value || 10);
    const totalPages = Math.max(1, Math.ceil(filteredTickets.length / pageSize));
    if (currentPage > totalPages) currentPage = totalPages;
    const startIdx = (currentPage - 1) * pageSize;
    const pagedTickets = filteredTickets.slice(startIdx, startIdx + pageSize);

    const overviewBody = $('overviewTicketRows');
    if (overviewBody) {
      overviewBody.innerHTML =
        pagedTickets
          .map(
            (t, idx) => `
          <tr>
            <td>${startIdx + idx + 1}</td>
            <td><strong>${esc(t.customer)}</strong></td>
            <td><code>${esc(t.ticket_code || t.id.slice(0, 8))}</code></td>
            <td>${pinCellHtml(t)}</td>
            <td><strong>${t.remaining} / ${t.initial_plays || 1}</strong></td>
            <td>${ticketStatusBadge(t)}</td>
            <td>${esc(formatDate(t.created_at))}</td>
            <td>
              <div style="display:flex;gap:6px;">
                <button class="btn btn-outline btn-sm" type="button" data-copy-ticket="${t.id}">Gửi mã</button>
                ${!t.revoked && t.remaining > 0 ? `<button class="btn btn-danger-soft btn-sm" type="button" data-revoke-ticket="${t.id}">Thu hồi</button>` : ''}
              </div>
            </td>
          </tr>`
          )
          .join('') || '<tr><td colspan="8" style="text-align:center;color:var(--muted);padding:20px;">Chưa có phiếu phù hợp bộ lọc.</td></tr>';
      bindPinAndTicketActions(overviewBody);
    }

    const pager = $('ticketPagination');
    if (pager) {
      pager.innerHTML = `
        <span>Hiển thị ${filteredTickets.length ? startIdx + 1 : 0}–${Math.min(startIdx + pageSize, filteredTickets.length)} trên ${filteredTickets.length} phiếu</span>
        <div style="display:flex;gap:6px;align-items:center;">
          <button class="btn btn-outline btn-sm" type="button" id="prevPageBtn" ${currentPage <= 1 ? 'disabled' : ''}>‹ Trước</button>
          <strong>Trang ${currentPage} / ${totalPages}</strong>
          <button class="btn btn-outline btn-sm" type="button" id="nextPageBtn" ${currentPage >= totalPages ? 'disabled' : ''}>Sau ›</button>
        </div>
      `;
      $('prevPageBtn')?.addEventListener('click', () => {
        if (currentPage > 1) {
          currentPage--;
          renderAllViews();
        }
      });
      $('nextPageBtn')?.addEventListener('click', () => {
        if (currentPage < totalPages) {
          currentPage++;
          renderAllViews();
        }
      });
    }

    // 2. Recent Plays & Recent Gifts on Overview
    const ticketById = new Map(tickets.map((t) => [t.id, t]));
    const recentPlaysBody = $('recentPlayRows');
    if (recentPlaysBody) {
      recentPlaysBody.innerHTML =
        results
          .slice(0, 6)
          .map((r) => {
            const t = ticketById.get(r.ticket_id);
            const g = GAMES.find((x) => x.id === r.game);
            return `
            <tr>
              <td>${esc(formatDate(r.created_at))}</td>
              <td><strong>${esc(t?.customer || '—')}</strong></td>
              <td>${esc(g?.shortName || r.game)}</td>
              <td class="wrap-cell">${esc(r.icon)} ${esc(r.prize_name)}</td>
            </tr>`;
          })
          .join('') || '<tr><td colspan="4" style="text-align:center;color:var(--muted);padding:16px;">Chưa có lượt chơi nào.</td></tr>';
    }

    const recentGiftsBody = $('recentGiftRows');
    if (recentGiftsBody) {
      recentGiftsBody.innerHTML =
        giftResults
          .slice(0, 6)
          .map((r) => {
            const t = ticketById.get(r.ticket_id);
            return `
            <tr>
              <td>${esc(formatDate(r.created_at))}</td>
              <td><strong>${esc(t?.customer || '—')}</strong></td>
              <td class="wrap-cell">${esc(r.icon)} ${esc(r.prize_name)}</td>
              <td>
                <button class="btn btn-sm ${r.delivered ? 'btn-outline' : 'btn-gold'}" type="button" data-deliver="${r.id}">
                  ${r.delivered ? '✓ Đã trao' : 'Xác nhận trao'}
                </button>
              </td>
            </tr>`;
          })
          .join('') || '<tr><td colspan="4" style="text-align:center;color:var(--muted);padding:16px;">Chưa có lượt trúng quà.</td></tr>';
      bindDeliverActions(recentGiftsBody);
    }

    // 3. Right Sidebar Prize Summary & System Notices
    const prizeSum = $('prizeSummaryList');
    if (prizeSum) {
      prizeSum.innerHTML = prizes
        .map(
          (p) => `
        <div class="sync-row">
          <span>${esc(p.icon)} ${esc(p.name)}</span>
          <strong>${Number(p.weight)}%</strong>
        </div>`
        )
        .join('');
    }

    const totalWeight = prizes.reduce((sum, p) => sum + Number(p.weight || 0), 0);
    const notices = $('systemNoticesList');
    if (notices) {
      notices.innerHTML = `
        <div style="padding:10px 12px;border-radius:12px;background:#fff9ec;border:1px solid var(--cream-border);">
          🎁 Hiện có <strong>${pendingGifts.length}</strong> phần quà đang chờ xác nhận trao cho khách.
        </div>
        <div style="padding:10px 12px;border-radius:12px;background:#f0fdf4;border:1px solid #bbf7d0;">
          📊 Tổng tỷ lệ thưởng đang áp dụng: <strong>${Number(totalWeight.toFixed(2))}%</strong> (dùng chung cho 5 mini game).
        </div>
        <div style="padding:10px 12px;border-radius:12px;background:#eff6ff;border:1px solid #bfdbfe;">
          🔒 Kết quả quay thưởng được xử lý hoàn toàn trên Supabase RPC để chống gian lận.
        </div>
      `;
    }

    // 4. Customers View
    const customerMap = new Map();
    for (const t of tickets) {
      const key = t.customer.trim().toLowerCase();
      if (!customerMap.has(key)) {
        customerMap.set(key, {
          name: t.customer.trim(),
          tickets: 0,
          remaining: 0,
          plays: 0,
          gifts: 0,
          pending: 0,
          lastAt: t.created_at
        });
      }
      const entry = customerMap.get(key);
      entry.tickets += 1;
      if (!t.revoked) entry.remaining += Number(t.remaining || 0);
      if (t.created_at > entry.lastAt) entry.lastAt = t.created_at;
    }
    for (const r of results) {
      const t = ticketById.get(r.ticket_id);
      if (!t) continue;
      const entry = customerMap.get(t.customer.trim().toLowerCase());
      if (!entry) continue;
      entry.plays += 1;
      if (r.kind === 'gift') {
        entry.gifts += 1;
        if (!r.delivered) entry.pending += 1;
      }
      if (r.created_at > entry.lastAt) entry.lastAt = r.created_at;
    }

    const q = ($('globalSearchInput')?.value || '').toLowerCase().trim();
    const customerRows = [...customerMap.values()].filter((c) => !q || c.name.toLowerCase().includes(q));
    if ($('customerSummaryRows')) {
      $('customerSummaryRows').innerHTML =
        customerRows
          .map(
            (c) => `
          <tr>
            <td><strong>${esc(c.name)}</strong></td>
            <td>${c.tickets}</td>
            <td><strong>${c.remaining}</strong></td>
            <td>${c.plays}</td>
            <td>${c.gifts} quà (${c.pending} chờ trao)</td>
            <td>${esc(formatDate(c.lastAt))}</td>
          </tr>`
          )
          .join('') || '<tr><td colspan="6" style="text-align:center;color:var(--muted);padding:20px;">Chưa có dữ liệu khách hàng.</td></tr>';
    }

    // 5. Full Tickets View
    const fullTicketsBody = $('fullTicketRows');
    if (fullTicketsBody) {
      fullTicketsBody.innerHTML =
        filteredTickets
          .map(
            (t, idx) => `
          <tr>
            <td>${idx + 1}</td>
            <td><strong>${esc(t.customer)}</strong></td>
            <td><code>${esc(t.ticket_code || t.id.slice(0, 8))}</code></td>
            <td class="wrap-cell">${esc(t.note || '—')}</td>
            <td><strong>${t.remaining} / ${t.initial_plays || 1}</strong></td>
            <td>${ticketStatusBadge(t)}</td>
            <td>${esc(formatDate(t.created_at))}</td>
            <td>
              <div style="display:flex;gap:6px;">
                <button class="btn btn-outline btn-sm" type="button" data-copy-ticket="${t.id}">Gửi mã</button>
                ${!t.revoked && t.remaining > 0 ? `<button class="btn btn-danger-soft btn-sm" type="button" data-revoke-ticket="${t.id}">Thu hồi</button>` : ''}
              </div>
            </td>
          </tr>`
          )
          .join('') || '<tr><td colspan="8" style="text-align:center;color:var(--muted);padding:20px;">Chưa có phiếu.</td></tr>';
      bindPinAndTicketActions(fullTicketsBody);
    }

    // 6. PIN Management View
    const pinBody = $('pinRows');
    if (pinBody) {
      pinBody.innerHTML =
        filteredTickets
          .map((t) => {
            const locked = t.locked_until && new Date(t.locked_until).getTime() > Date.now();
            return `
            <tr>
              <td><code>${esc(t.ticket_code || t.id.slice(0, 8))}</code></td>
              <td><strong>${esc(t.customer)}</strong></td>
              <td>${pinCellHtml(t)}</td>
              <td>${t.failed_attempts || 0} / 5</td>
              <td>${locked ? '<span class="badge badge-red">Đang tạm khóa</span>' : '<span class="badge badge-green">Bình thường</span>'}</td>
              <td><button class="btn btn-outline btn-sm" type="button" data-copy-ticket="${t.id}">Sao chép thông tin</button></td>
            </tr>`;
          })
          .join('') || '<tr><td colspan="6" style="text-align:center;color:var(--muted);padding:20px;">Chưa có dữ liệu PIN.</td></tr>';
      bindPinAndTicketActions(pinBody);
    }

    // 7. Full Game History View
    const gameFilter = $('historyGameFilter')?.value || 'all';
    const filteredHistory = results.filter((r) => {
      if (gameFilter !== 'all' && r.game !== gameFilter) return false;
      if (q) {
        const t = ticketById.get(r.ticket_id);
        const hay = `${t?.customer || ''} ${t?.ticket_code || ''} ${r.prize_name}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    if ($('historyRows')) {
      $('historyRows').innerHTML =
        filteredHistory
          .map((r) => {
            const t = ticketById.get(r.ticket_id);
            const g = GAMES.find((x) => x.id === r.game);
            const badge =
              r.kind === 'gift'
                ? r.delivered
                  ? '<span class="badge badge-green">✓ Đã trao</span>'
                  : '<span class="badge badge-amber">Chờ trao</span>'
                : r.kind === 'again'
                ? '<span class="badge badge-green">+1 lượt</span>'
                : '<span class="badge badge-gray">Không trúng</span>';
            return `
            <tr>
              <td>${esc(formatDate(r.created_at))}</td>
              <td><strong>${esc(t?.customer || '—')}</strong></td>
              <td><code>${esc(t?.ticket_code || '—')}</code></td>
              <td>${esc(g?.icon || '')} ${esc(g?.name || r.game)}</td>
              <td class="wrap-cell">${esc(r.icon)} ${esc(r.prize_name)}</td>
              <td>${badge}</td>
            </tr>`;
          })
          .join('') || '<tr><td colspan="6" style="text-align:center;color:var(--muted);padding:20px;">Chưa có lịch sử chơi.</td></tr>';
    }

    // 8. Deliveries View
    const deliveryFilter = $('deliveryStatusFilter')?.value || 'all';
    const filteredDeliveries = giftResults.filter((r) => {
      if (deliveryFilter === 'pending' && r.delivered) return false;
      if (deliveryFilter === 'delivered' && !r.delivered) return false;
      if (q) {
        const t = ticketById.get(r.ticket_id);
        const hay = `${t?.customer || ''} ${t?.ticket_code || ''} ${r.prize_name}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    const delBody = $('deliveryRows');
    if (delBody) {
      delBody.innerHTML =
        filteredDeliveries
          .map((r) => {
            const t = ticketById.get(r.ticket_id);
            const g = GAMES.find((x) => x.id === r.game);
            return `
            <tr>
              <td>${esc(formatDate(r.created_at))}</td>
              <td><strong>${esc(t?.customer || '—')}</strong></td>
              <td><code>${esc(t?.ticket_code || '—')}</code></td>
              <td>${esc(g?.shortName || r.game)}</td>
              <td class="wrap-cell">${esc(r.icon)} ${esc(r.prize_name)}</td>
              <td>${r.delivered_at ? esc(formatDate(r.delivered_at)) : '—'}</td>
              <td>
                <button class="btn btn-sm ${r.delivered ? 'btn-outline' : 'btn-gold'}" type="button" data-deliver="${r.id}">
                  ${r.delivered ? '✓ Đã trao' : 'Xác nhận trao'}
                </button>
              </td>
            </tr>`;
          })
          .join('') || '<tr><td colspan="7" style="text-align:center;color:var(--muted);padding:20px;">Chưa có lượt trúng quà phù hợp.</td></tr>';
      bindDeliverActions(delBody);
    }
  }

  ['globalSearchInput', 'ticketStatusFilter', 'ticketFromDate', 'ticketToDate', 'ticketPageSize', 'historyGameFilter', 'deliveryStatusFilter'].forEach((id) => {
    $(id)?.addEventListener('input', () => {
      currentPage = 1;
      renderAllViews();
    });
    $(id)?.addEventListener('change', () => {
      currentPage = 1;
      renderAllViews();
    });
  });

  // ========================================================================
  // PRIZE CONFIGURATION EDITOR
  // ========================================================================
  function updatePrizeTotal() {
    const sum = draftPrizes.reduce((acc, p) => acc + Number(p.weight || 0), 0);
    const label = $('prizeTotalLabel');
    if (!label) return;
    label.textContent = `Tổng tỷ lệ: ${Number(sum.toFixed(4))}%`;
    label.style.color = Math.abs(sum - 100) < 1e-6 ? 'var(--green)' : 'var(--red)';
  }

  function renderPrizeEditor() {
    const container = $('prizeEditorRows');
    if (!container) return;
    container.innerHTML = draftPrizes
      .map(
        (p, idx) => `
      <div class="prize-edit-row" data-prize-idx="${idx}">
        <input data-field="icon" aria-label="Icon" value="${esc(p.icon)}" maxlength="12">
        <input data-field="name" aria-label="Tên phần thưởng" value="${esc(p.name)}" maxlength="100">
        <select data-field="kind" aria-label="Loại phần thưởng">
          <option value="gift" ${p.kind === 'gift' ? 'selected' : ''}>Quà tặng</option>
          <option value="miss" ${p.kind === 'miss' ? 'selected' : ''}>Không trúng</option>
          <option value="again" ${p.kind === 'again' ? 'selected' : ''}>Chơi thêm 1 lượt</option>
        </select>
        <input data-field="weight" aria-label="Tỷ lệ phần trăm" type="number" min="0" max="100" step="0.01" value="${p.weight}">
        <button class="btn btn-danger-soft btn-sm" type="button" aria-label="Xóa phần thưởng">×</button>
      </div>`
      )
      .join('');

    container.querySelectorAll('[data-prize-idx]').forEach((row) => {
      const idx = Number(row.dataset.prizeIdx);
      row.querySelectorAll('[data-field]').forEach((input) => {
        input.addEventListener('input', () => {
          dirtyPrizes = true;
          const field = input.dataset.field;
          draftPrizes[idx][field] = field === 'weight' ? Number(input.value) : input.value;
          updatePrizeTotal();
        });
      });
      row.querySelector('button').onclick = () => {
        dirtyPrizes = true;
        draftPrizes.splice(idx, 1);
        renderPrizeEditor();
      };
    });
    updatePrizeTotal();
  }

  $('addPrizeBtn')?.addEventListener('click', () => {
    if (draftPrizes.length >= 16) {
      showAdminAlert('Tối đa 16 ô phần thưởng.', 'err');
      return;
    }
    dirtyPrizes = true;
    draftPrizes.push({ id: uuid(), name: 'Phần quà mới', icon: '🎁', kind: 'gift', weight: 0 });
    renderPrizeEditor();
  });

  $('resetPrizesBtn')?.addEventListener('click', () => {
    if (!window.confirm('Khôi phục cấu hình phần thưởng mặc định theo poster? Cần bấm Lưu để áp dụng.')) return;
    dirtyPrizes = true;
    draftPrizes = structuredClone(DEFAULT_PRIZES);
    renderPrizeEditor();
  });

  $('savePrizesBtn')?.addEventListener('click', async () => {
    const total = draftPrizes.reduce((acc, p) => acc + Number(p.weight || 0), 0);
    const invalid =
      draftPrizes.length < 2 ||
      draftPrizes.length > 16 ||
      draftPrizes.some(
        (p) => !String(p.name).trim() || !String(p.icon).trim() || !Number.isFinite(p.weight) || p.weight < 0 || p.weight > 100
      ) ||
      Math.abs(total - 100) > 1e-6 ||
      !draftPrizes.some((p) => p.kind !== 'again' && p.weight > 0);

    if (invalid) {
      showAdminAlert('Cần từ 2–16 ô hợp lệ, tổng tỷ lệ bằng đúng 100% và có ít nhất 1 ô kết thúc lượt.', 'err');
      return;
    }

    try {
      await rpc('set_prizes', { p_prizes: draftPrizes }, true);
      dirtyPrizes = false;
      await refreshData();
      showAdminAlert('✓ Đã lưu cấu hình phần thưởng mới lên Supabase!', 'info');
    } catch (err) {
      showAdminAlert(err.message, 'err');
    }
  });

  // ========================================================================
  // CSV EXPORTS (FORMULA-INJECTION SAFE)
  // ========================================================================
  function downloadCsv(filename, rows) {
    const escapeCell = (val) =>
      `"${String(val ?? '').replace(/^[=+@\-\t\r]/, "'$&").replaceAll('"', '""')}"`;
    const csv = '\ufeff' + rows.map((row) => row.map(escapeCell).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function exportResultsCsv() {
    const ticketById = new Map(tickets.map((t) => [t.id, t]));
    const rows = [
      ['Thời gian', 'Khách hàng', 'Mã phiếu', 'Trò chơi', 'Phần thưởng', 'Trạng thái'],
      ...results.map((r) => {
        const t = ticketById.get(r.ticket_id);
        const g = GAMES.find((x) => x.id === r.game);
        const st = r.kind === 'gift' ? (r.delivered ? 'Đã trao' : 'Chờ trao') : r.kind === 'again' ? 'Chơi thêm' : 'Không trúng';
        return [formatDate(r.created_at), t?.customer || '—', t?.ticket_code || '—', g?.name || r.game, r.prize_name, st];
      })
    ];
    downloadCsv('sieu-thi-dang-ket-qua.csv', rows);
  }

  function exportTicketsCsv() {
    const rows = [
      ['Mã phiếu', 'Khách hàng', 'Lượt còn lại', 'Tổng lượt cấp', 'Trạng thái', 'Ghi chú', 'Ngày tạo'],
      ...tickets.map((t) => [
        t.ticket_code || t.id,
        t.customer,
        t.remaining,
        t.initial_plays || 1,
        t.revoked ? 'Đã thu hồi' : t.remaining > 0 ? 'Đang hoạt động' : 'Đã sử dụng',
        t.note || '',
        formatDate(t.created_at)
      ])
    ];
    downloadCsv('sieu-thi-dang-phieu.csv', rows);
  }

  ['sidebarExportBtn', 'historyExportBtn', 'deliveryExportBtn'].forEach((id) => {
    $(id)?.addEventListener('click', exportResultsCsv);
  });
  ['exportTicketsCsvBtn', 'ticketsExportBtn'].forEach((id) => {
    $(id)?.addEventListener('click', exportTicketsCsv);
  });

  // ========================================================================
  // BOOTSTRAP
  // ========================================================================
  checkLoginConnection();
  const existingSession = getAuth();
  if (existingSession) {
    rpc('is_admin', {}, true)
      .then((ok) => {
        if (ok) return enterDashboard();
        setAuth(null);
      })
      .catch(() => setAuth(null));
  }
})();

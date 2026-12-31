// frontend/js/navbar.js
(function () {
  const APP_ROUTES = [
    '/pages/dashboard.html',
    '/pages/billing.html',
    '/pages/history.html',
    '/pages/products.html',
    '/pages/inventory.html',
    '/pages/customers.html',
    '/pages/gst-reports.html',
    '/pages/analytics.html',
    '/pages/settings.html',
  ];

  function applyAppShellClass() {
    const path = window.location.pathname || '/';
    if (APP_ROUTES.some((r) => path.includes(r))) {
      document.body.classList.add('app-shell');
    }
  }

  function updateOfflineBanner() {
    let banner = document.getElementById('offlineStatusBanner');
    if (navigator.onLine) {
      if (banner) banner.remove();
      return;
    }
    if (!banner) {
      banner = document.createElement('div');
      banner.id = 'offlineStatusBanner';
      banner.className = 'offline-banner no-print';
      banner.setAttribute('role', 'status');
      banner.textContent = 'Offline mode: cached workspaces remain readable; billing drafts save locally until reconnected.';
      document.body.prepend(banner);
    }
  }

  async function loadNavbar() {
    applyAppShellClass();
    updateOfflineBanner();
    initMobileKeyboardGuard();
    const placeholder = document.getElementById('navbar-placeholder');
    if (placeholder) {
      try {
        const res = await fetch('/components/navbar.html', { cache: 'no-cache' });
        if (res.ok) {
          placeholder.innerHTML = await res.text();
          initMobileDrawer();
          attachAuthHandlers();
          markActiveLink();
          if (window.BillPWA && typeof window.BillPWA.syncInstallButtons === 'function') {
            window.BillPWA.syncInstallButtons();
          }
        }
      } catch (err) {
        console.error('Failed to load navbar:', err);
      }
    }
    renderFooter();
  }

  function renderFooter() {
    if (document.querySelector('footer.ledger-footer')) return;
    const footer = document.createElement('footer');
    footer.className = 'ledger-footer no-print';
    footer.innerHTML = `
      <div class="container d-flex flex-column flex-sm-row justify-content-between align-items-start align-items-sm-center gap-2">
        <div>
          <span style="color: var(--text-primary); font-weight: 600;" translate="no">Smart Billing</span>
          <span class="ms-2">GST invoicing, atomic inventory ledger, and tax reports.</span>
        </div>
        <div class="d-flex align-items-center gap-3">
          <a href="/terms">Terms of Service</a>
          <a href="/privacy">Privacy Policy</a>
        </div>
      </div>
    `;
    document.body.appendChild(footer);
  }

  function initMobileDrawer() {
    const openBtn = document.getElementById('mobileMenuOpen');
    const closeBtn = document.getElementById('mobileMenuClose');
    const drawer = document.getElementById('mobileDrawer');
    const overlay = document.getElementById('drawerOverlay');
    if (!openBtn || !drawer || !overlay) return;

    const openDrawer = () => {
      drawer.classList.add('active');
      overlay.classList.add('active');
      openBtn.setAttribute('aria-expanded', 'true');
      document.body.style.overflow = 'hidden';
      if (closeBtn) closeBtn.focus();
    };

    const closeDrawer = () => {
      drawer.classList.remove('active');
      overlay.classList.remove('active');
      openBtn.setAttribute('aria-expanded', 'false');
      document.body.style.overflow = '';
    };

    openBtn.addEventListener('click', openDrawer);
    if (closeBtn) closeBtn.addEventListener('click', closeDrawer);
    overlay.addEventListener('click', closeDrawer);
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && drawer.classList.contains('active')) closeDrawer();
    });
  }

  function markActiveLink() {
    const currentPath = window.location.pathname || '/';
    document.querySelectorAll('.saas-nav-link, .mobile-bottom-link').forEach((link) => {
      const href = link.getAttribute('href');
      if (href && href !== '/' && currentPath.includes(href)) {
        link.classList.add('active');
      }
    });
  }

  function attachAuthHandlers() {
    const groups = [
      {
        login: document.getElementById('navLoginBtn'),
        reg: document.getElementById('navRegisterBtn'),
        user: document.getElementById('navUsername'),
        logout: document.getElementById('navLogoutBtn'),
      },
      {
        login: document.getElementById('mobLoginBtn'),
        reg: document.getElementById('mobRegisterBtn'),
        user: document.getElementById('mobUsername'),
        logout: document.getElementById('mobLogoutBtn'),
      },
      {
        login: document.getElementById('sideLoginBtn'),
        reg: document.getElementById('sideRegisterBtn'),
        user: document.getElementById('sideUsername'),
        logout: document.getElementById('sideLogoutBtn'),
      },
    ];

    function updateAuthUI() {
      const token = localStorage.getItem('token');
      const userName = localStorage.getItem('userName') || 'Account';

      groups.forEach((g) => {
        if (token) {
          g.login?.classList.add('d-none');
          g.reg?.classList.add('d-none');
          if (g.user) {
            g.user.textContent = userName;
            g.user.classList.remove('d-none');
          }
          g.logout?.classList.remove('d-none');
        } else {
          g.login?.classList.remove('d-none');
          g.reg?.classList.remove('d-none');
          g.user?.classList.add('d-none');
          g.logout?.classList.add('d-none');
        }
      });
    }

    const handleLogout = (e) => {
      e.preventDefault();
      localStorage.removeItem('token');
      localStorage.removeItem('userName');
      updateAuthUI();
      window.location.replace('/pages/login.html');
    };

    groups.forEach((g) => g.logout?.addEventListener('click', handleLogout));

    updateAuthUI();
    window.updateNavbarAuth = updateAuthUI;
  }

  function initMobileKeyboardGuard() {
    const isEditable = (el) => {
      if (!el) return false;
      const tag = (el.tagName || '').toLowerCase();
      return tag === 'input' || tag === 'textarea' || tag === 'select' || el.isContentEditable;
    };

    const updateKeyboardState = () => {
      if (window.innerWidth >= 768) {
        document.body.classList.remove('keyboard-open');
        return;
      }
      const vv = window.visualViewport;
      const keyboardLikely = vv && vv.height < window.innerHeight * 0.78;
      if (keyboardLikely || isEditable(document.activeElement)) {
        document.body.classList.add('keyboard-open');
      } else {
        document.body.classList.remove('keyboard-open');
      }
    };

    document.addEventListener('focusin', (e) => {
      if (!isEditable(e.target) || window.innerWidth >= 768) return;
      document.body.classList.add('keyboard-open');
      setTimeout(() => {
        try {
          e.target.scrollIntoView({ block: 'center', behavior: 'auto' });
        } catch {}
      }, 60);
    });

    document.addEventListener('focusout', () => {
      setTimeout(updateKeyboardState, 120);
    });

    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', updateKeyboardState);
    }
  }

  window.addEventListener('online', updateOfflineBanner);
  window.addEventListener('offline', updateOfflineBanner);

  window.addEventListener('storage', (ev) => {
    if (ev.key === 'token' || ev.key === 'userName') {
      setTimeout(() => {
        if (window.updateNavbarAuth) window.updateNavbarAuth();
      }, 50);
    }
  });

  window.addEventListener('authChanged', () => {
    if (window.updateNavbarAuth) window.updateNavbarAuth();
  });

  document.addEventListener('DOMContentLoaded', loadNavbar);
})();

// frontend/js/pwa.js
(function () {
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker
        .register('/sw.js')
        .then((reg) => console.log('Service Worker Registered:', reg.scope))
        .catch((err) => console.error('Service Worker Registration Failed:', err));
    });
  }

  let deferredPrompt = null;

  function detectPlatform() {
    const ua = navigator.userAgent || '';
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      window.matchMedia('(display-mode: window-controls-overlay)').matches ||
      window.navigator.standalone === true;

    const isIOS =
      /iPad|iPhone|iPod/.test(ua) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const isAndroid = /Android/i.test(ua);
    const isMacSafari = /Macintosh/.test(ua) && /Safari/.test(ua) && !/Chrome|Edg|Firefox/.test(ua);
    const isDesktop = !isIOS && !isAndroid;

    return { isStandalone, isIOS, isAndroid, isMacSafari, isDesktop };
  }

  function applyDeviceAttributes() {
    const info = detectPlatform();
    const root = document.documentElement;
    root.dataset.appMode = info.isStandalone ? 'standalone' : 'browser';
    root.dataset.platform = info.isIOS
      ? 'ios'
      : info.isAndroid
      ? 'android'
      : 'desktop';
  }

  function syncInstallButtons() {
    const info = detectPlatform();
    const installBtns = document.querySelectorAll('.pwa-install-btn');
    const statusTags = document.querySelectorAll('.pwa-installed-badge');

    installBtns.forEach((btn) => {
      if (info.isStandalone) {
        btn.style.display = 'none';
      } else {
        btn.style.display = 'inline-flex';
        const label = btn.querySelector('.pwa-btn-label');
        if (label) {
          label.textContent = deferredPrompt ? 'Install App' : 'Get App';
        }
      }
    });

    statusTags.forEach((el) => {
      el.style.display = info.isStandalone ? 'inline-flex' : 'none';
    });
  }

  function openInstallGuideModal() {
    const info = detectPlatform();
    let modal = document.getElementById('pwaInstallGuideModal');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'pwaInstallGuideModal';
      modal.className = 'ledger-modal-backdrop';
      modal.setAttribute('role', 'dialog');
      modal.setAttribute('aria-modal', 'true');
      modal.setAttribute('aria-labelledby', 'pwaGuideTitle');
      modal.innerHTML = `
        <div class="ledger-modal-dialog">
          <div class="d-flex justify-content-between align-items-center pb-3 mb-3" style="border-bottom: 1px solid var(--border-subtle);">
            <h2 class="section-heading" id="pwaGuideTitle">Install Smart Billing</h2>
            <button type="button" class="saas-btn saas-btn-secondary saas-btn-sm" id="pwaGuideCloseBtn" aria-label="Close install instructions">Close</button>
          </div>
          <div id="pwaGuideBody" style="font-size: 0.875rem; color: var(--text-secondary);"></div>
        </div>
      `;
      document.body.appendChild(modal);

      modal.addEventListener('click', (e) => {
        if (e.target === modal) closeInstallGuideModal();
      });
      document.getElementById('pwaGuideCloseBtn')?.addEventListener('click', closeInstallGuideModal);
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && modal.classList.contains('open')) closeInstallGuideModal();
      });
    }

    const body = document.getElementById('pwaGuideBody');
    if (body) {
      let title = 'Install on Desktop or Mobile';
      let steps = [];
      if (info.isIOS) {
        title = 'iPhone & iPad (Safari)';
        steps = [
          '1. Tap the Share icon at the bottom or top toolbar in Safari.',
          '2. Scroll down and select "Add to Home Screen".',
          '3. Tap "Add" to launch Smart Billing as a full-screen app.',
        ];
      } else if (info.isMacSafari) {
        title = 'macOS (Safari)';
        steps = [
          '1. Open the "File" menu in Safari.',
          '2. Click "Add to Dock".',
          '3. Confirm "Add" to run Smart Billing as a standalone Mac app.',
        ];
      } else if (info.isAndroid) {
        title = 'Android (Chrome / Edge)';
        steps = [
          '1. Open the browser menu (three dots at the top right).',
          '2. Tap "Install app" or "Add to Home screen".',
          '3. Confirm to install Smart Billing on your home screen and app drawer.',
        ];
      } else {
        title = 'Windows / macOS / Linux (Chrome or Edge)';
        steps = [
          '1. Look for the Install icon on the right side of the browser address bar.',
          '2. Or open the browser menu and select "Save and share" > "Install Smart Billing".',
          '3. Once installed, Smart Billing opens in its own desktop window with app shortcuts.',
        ];
      }

      body.innerHTML = '';
      const heading = document.createElement('div');
      heading.className = 'fw-semibold mb-2';
      heading.style.color = 'var(--text-primary)';
      heading.textContent = title;
      body.appendChild(heading);

      const list = document.createElement('ol');
      list.className = 'ledger-divider-list';
      steps.forEach((step) => {
        const row = document.createElement('li');
        row.textContent = step;
        list.appendChild(row);
      });
      body.appendChild(list);
    }

    modal.classList.add('open');
    document.getElementById('pwaGuideCloseBtn')?.focus();
  }

  function closeInstallGuideModal() {
    const modal = document.getElementById('pwaInstallGuideModal');
    if (modal) modal.classList.remove('open');
  }

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e;
    syncInstallButtons();
  });

  document.addEventListener('click', async (e) => {
    const btn = e.target.closest('.pwa-install-btn');
    if (!btn) return;

    if (deferredPrompt) {
      deferredPrompt.prompt();
      try {
        await deferredPrompt.userChoice;
      } catch {}
      deferredPrompt = null;
      syncInstallButtons();
    } else {
      openInstallGuideModal();
    }
  });

  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    applyDeviceAttributes();
    syncInstallButtons();
  });

  document.addEventListener('DOMContentLoaded', () => {
    applyDeviceAttributes();
    syncInstallButtons();
  });

  window.BillPWA = {
    syncInstallButtons,
    applyDeviceAttributes,
    openInstallGuideModal,
  };
})();

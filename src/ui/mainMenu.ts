import { STARTER_TEMPLATES, StarterTemplateId } from '../core/starterWorlds';
import type { AppPreferences, DrivingSide, GamePhase, WorldSummary } from '../core/types';
import { ICONS } from './icons';
import { escapeHtml } from './toast';

export interface MainMenuCallbacks {
  onCreateWorld: (name: string, templateId: StarterTemplateId, drivingSide: DrivingSide) => void;
  onOpenWorld: (worldId: string, startPhase: GamePhase) => void;
  onDuplicateWorld: (worldId: string) => void;
  onExportWorld: (worldId: string) => void;
  onDeleteWorld: (worldId: string) => void;
  onImportJsonFile: (file: File) => void;
  onUpdatePrefs: (patch: Partial<AppPreferences>) => void;
}

export function buildMainMenu(
  worlds: WorldSummary[],
  prefs: AppPreferences,
  callbacks: MainMenuCallbacks,
): HTMLElement {
  const overlay = document.createElement('div');
  overlay.className = 'menu-overlay';

  const latestWorld = worlds[0] ?? null;

  overlay.innerHTML = `
    <header class="menu-header">
      <div class="brand-mark">
        <div class="brand-icon">${ICONS.brand}</div>
        <div>
          <h1 class="brand-title">Wayscape</h1>
          <p class="brand-sub">Arsitektur Jalan, Dekorasi Lingkungan & Simulasi Hidup 24 Jam</p>
        </div>
      </div>
      <div style="display:flex;align-items:center;gap:8px;">
        <button class="btn glass btn-pill btn-sm" data-open-settings>
          ${ICONS.settings}<span>Pengaturan</span>
        </button>
      </div>
    </header>

    <main class="menu-main">
      <section class="menu-hero-panel glass-strong">
        <h2>Rancang jalan impian, hidupkan ritme dunia.</h2>
        <p>
          Bangun jaringan jalan dari satuan 1 lajur hingga tol 6 lajur, perluas lahan sebebasnya,
          atur intensitas spawn & bobot tujuan, hias taman dan bangunan, lalu saksikan arus lalu lintas mengalir dinamis sepanjang 24 jam.
        </p>

        <div class="menu-actions">
          ${
            latestWorld
              ? `<button class="btn btn-primary" data-continue>
                  ${ICONS.play}<span>Lanjutkan "${escapeHtml(latestWorld.name)}"</span>
                </button>`
              : ''
          }
          <button class="btn ${latestWorld ? 'btn-warm' : 'btn-primary'}" data-new-world>
            ${ICONS.plus}<span>Buat Dunia Baru</span>
          </button>
          <div class="menu-actions-row">
            <button class="btn btn-subtle" data-quick-demo>
              ${ICONS.sparkles}<span>Demo Cepat</span>
            </button>
            <button class="btn btn-subtle" data-import-btn>
              ${ICONS.upload}<span>Impor JSON</span>
            </button>
          </div>
          <input type="file" accept=".json,.wayscape.json" class="sr-only" data-import-input />
        </div>

        <div class="menu-feature-strip">
          <span class="feature-chip">Satuan 1 Lajur & Paket Multi-Lajur</span>
          <span class="feature-chip">Kurva Spawn 24 Jam</span>
          <span class="feature-chip">9 Variasi Kendaraan</span>
          <span class="feature-chip">Multi-World</span>
        </div>
      </section>

      <section class="worlds-panel glass-strong">
        <div class="worlds-panel-header">
          <h3>Koleksi Dunia Tersimpan</h3>
          <span class="worlds-count mono">${worlds.length} Dunia</span>
        </div>
        <div class="worlds-grid" data-worlds-grid></div>
      </section>
    </main>

    <footer class="menu-footer">
      <span>Tips HP/Sentuh: Gunakan 2 jari untuk cubit zoom & geser peta di mode apa pun.</span>
      <span class="mono hide-mobile">Wayscape v1.0</span>
    </footer>
  `;

  // Wire Hero actions
  overlay.querySelector('[data-continue]')?.addEventListener('click', () => {
    if (latestWorld) callbacks.onOpenWorld(latestWorld.id, 'creative');
  });

  overlay.querySelector('[data-new-world]')!.addEventListener('click', () => {
    openNewWorldModal(overlay, callbacks.onCreateWorld);
  });

  overlay.querySelector('[data-quick-demo]')!.addEventListener('click', () => {
    callbacks.onCreateWorld('Kota Taman', 'garden_town', 'left');
  });

  const importInput = overlay.querySelector<HTMLInputElement>('[data-import-input]')!;
  overlay.querySelector('[data-import-btn]')!.addEventListener('click', () => {
    importInput.click();
  });
  importInput.addEventListener('change', () => {
    const file = importInput.files?.[0];
    if (file) callbacks.onImportJsonFile(file);
    importInput.value = '';
  });

  overlay.querySelector('[data-open-settings]')!.addEventListener('click', () => {
    openSettingsModal(overlay, prefs, callbacks.onUpdatePrefs);
  });

  // Render World Library Cards
  const grid = overlay.querySelector<HTMLDivElement>('[data-worlds-grid]')!;
  if (worlds.length === 0) {
    grid.innerHTML = `
      <div class="empty-worlds" style="grid-column:1 / -1;">
        <div style="opacity:0.65;">${ICONS.layers}</div>
        <strong>Belum ada dunia tersimpan</strong>
        <p class="help-note">Klik <strong>Buat Dunia Baru</strong> atau <strong>Demo Cepat</strong> untuk mulai membangun jaringan jalan pertama Anda.</p>
      </div>
    `;
  } else {
    for (const w of worlds) {
      const card = document.createElement('article');
      card.className = 'world-card';
      const dateStr = formatRelativeDate(w.updatedAt);
      const sideLabel = w.drivingSide === 'left' ? 'Lajur Kiri' : 'Lajur Kanan';

      card.innerHTML = `
        <div class="world-thumb" data-open-creative>
          ${
            w.thumbnailDataUrl
              ? `<img src="${w.thumbnailDataUrl}" alt="Pratinjau ${escapeHtml(w.name)}" />`
              : `<div style="width:100%;height:100%;display:grid;place-items:center;color:var(--ink-muted);font-size:12px;font-weight:600;">${w.widthMeters}×${w.heightMeters} m</div>`
          }
          <span class="world-thumb-badge">${sideLabel}</span>
        </div>
        <div class="world-card-body">
          <h4 class="world-card-title" title="${escapeHtml(w.name)}">${escapeHtml(w.name)}</h4>
          <div class="world-card-meta">
            <span>${w.roadCount} jalan</span>
            <span>•</span>
            <span>${w.propCount} hiasan</span>
            <span>•</span>
            <span>${dateStr}</span>
          </div>
          <div class="world-card-actions">
            <button class="btn btn-primary btn-sm btn-open" data-open-creative>Kreatif</button>
            <button class="btn btn-warm btn-sm" data-open-live title="Mulai Simulasi Langsung">${ICONS.play}</button>
            <button class="btn btn-subtle btn-icon btn-sm" data-dup title="Duplikat Dunia">${ICONS.copy}</button>
            <button class="btn btn-subtle btn-icon btn-sm" data-exp title="Ekspor JSON">${ICONS.download}</button>
            <button class="btn btn-danger-soft btn-icon btn-sm" data-del title="Hapus Dunia">${ICONS.trash}</button>
          </div>
        </div>
      `;

      card.querySelectorAll('[data-open-creative]').forEach((el) => {
        el.addEventListener('click', () => callbacks.onOpenWorld(w.id, 'creative'));
      });
      card.querySelector('[data-open-live]')!.addEventListener('click', () => {
        callbacks.onOpenWorld(w.id, 'live');
      });
      card.querySelector('[data-dup]')!.addEventListener('click', () => {
        callbacks.onDuplicateWorld(w.id);
      });
      card.querySelector('[data-exp]')!.addEventListener('click', () => {
        callbacks.onExportWorld(w.id);
      });
      card.querySelector('[data-del]')!.addEventListener('click', () => {
        openConfirmDeleteModal(overlay, w.name, () => callbacks.onDeleteWorld(w.id));
      });
      grid.appendChild(card);
    }
  }

  return overlay;
}

function openNewWorldModal(
  parent: HTMLElement,
  onCreate: (name: string, templateId: StarterTemplateId, drivingSide: DrivingSide) => void,
): void {
  let selectedTemplate: StarterTemplateId = 'garden_town';
  let drivingSide: DrivingSide = 'left';

  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  backdrop.innerHTML = `
    <div class="modal-card glass-strong" role="dialog" aria-modal="true" aria-label="Buat Dunia Baru">
      <div class="modal-header">
        <h3>Buat Dunia Baru</h3>
        <button class="btn btn-subtle btn-icon" data-close aria-label="Tutup">${ICONS.close}</button>
      </div>
      <div class="modal-body">
        <div>
          <div class="section-label" style="margin-bottom:6px;"><span>Nama Dunia</span></div>
          <input type="text" class="input-field" maxlength="32" value="Nusantara Baru" placeholder="Masukkan nama dunia..." data-name-input />
        </div>

        <div>
          <div class="section-label" style="margin-bottom:6px;"><span>Pilih Template Awal</span></div>
          <div class="template-grid" data-tpl-grid>
            ${STARTER_TEMPLATES.map(
              (t) => `
              <button type="button" class="template-card ${t.id === selectedTemplate ? 'active' : ''}" data-tpl="${t.id}">
                <strong>${t.name}</strong>
                <span>${t.description}</span>
              </button>`,
            ).join('')}
          </div>
        </div>

        <div>
          <div class="section-label" style="margin-bottom:6px;"><span>Aturan Lajur Lalu Lintas</span></div>
          <div class="segmented" style="width:100%;" data-side-seg>
            <button type="button" class="segmented-btn active" data-side="left">Lajur Kiri (Indonesia)</button>
            <button type="button" class="segmented-btn" data-side="right">Lajur Kanan</button>
          </div>
        </div>
      </div>
      <div class="modal-footer">
        <button type="button" class="btn btn-subtle" data-close>Batal</button>
        <button type="button" class="btn btn-primary" data-submit>${ICONS.plus}<span>Buat & Mulai Berkreasi</span></button>
      </div>
    </div>
  `;

  const close = () => backdrop.remove();
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) close();
  });
  backdrop.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', close));

  const nameInput = backdrop.querySelector<HTMLInputElement>('[data-name-input]')!;
  backdrop.querySelectorAll<HTMLButtonElement>('[data-tpl]').forEach((btn) => {
    btn.addEventListener('click', () => {
      selectedTemplate = btn.dataset.tpl as StarterTemplateId;
      backdrop.querySelectorAll('[data-tpl]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
    });
  });

  backdrop.querySelectorAll<HTMLButtonElement>('[data-side]').forEach((btn) => {
    btn.addEventListener('click', () => {
      drivingSide = btn.dataset.side as DrivingSide;
      backdrop.querySelectorAll('[data-side]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
    });
  });

  backdrop.querySelector('[data-submit]')!.addEventListener('click', () => {
    const finalName = nameInput.value.trim() || 'Dunia Baru';
    close();
    onCreate(finalName, selectedTemplate, drivingSide);
  });

  parent.appendChild(backdrop);
  setTimeout(() => nameInput.focus(), 40);
}

function openSettingsModal(
  parent: HTMLElement,
  prefs: AppPreferences,
  onUpdate: (patch: Partial<AppPreferences>) => void,
): void {
  const local = { ...prefs };
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  backdrop.innerHTML = `
    <div class="modal-card glass-strong" role="dialog" aria-modal="true" aria-label="Pengaturan">
      <div class="modal-header">
        <h3>Pengaturan & Panduan</h3>
        <button class="btn btn-subtle btn-icon" data-close aria-label="Tutup">${ICONS.close}</button>
      </div>
      <div class="modal-body">
        <div class="toggle-row">
          <div class="toggle-label">
            <strong>Efek Suara Interaksi</strong>
            <span>Suara lembut saat membangun jalan, menanam pohon, & simulasi</span>
          </div>
          <button class="switch" role="switch" aria-checked="${local.soundEnabled}" data-sound></button>
        </div>

        <div class="toggle-row">
          <div class="toggle-label">
            <strong>Snap Otomatis ke Grid (20 m)</strong>
            <span>Bantu meluruskan jalan secara rapi saat menggambar</span>
          </div>
          <button class="switch" role="switch" aria-checked="${local.snapToGrid}" data-snap></button>
        </div>

        <div class="toggle-row">
          <div class="toggle-label">
            <strong>Tampilkan Badge Portal di Mode Simulasi</strong>
            <span>Memperlihatkan intensitas spawn & bobot tujuan saat dunia berjalan</span>
          </div>
          <button class="switch" role="switch" aria-checked="${local.showFlowOverlay}" data-overlay></button>
        </div>

        <div class="inspector-section" style="padding-top:12px;border-top:1px solid var(--border-hairline);">
          <div class="section-label"><span>Kontrol Singkat</span></div>
          <p class="help-note">
            • <strong>HP / Layar Sentuh:</strong> Cubit 2 jari untuk zoom & geser peta. Seret 1 jari saat mode Jalan untuk menarik jalan lurus/lengkung, atau sapukan kuas pohon.<br/>
            • <strong>Desktop:</strong> Scroll untuk zoom, klik kanan/tengah untuk geser kamera. Pintasan: <code>1–5</code> pilih alat, <code>Ctrl+Z/Y</code> undo/redo, <code>Spasi</code> jeda simulasi, <code>H</code> peta kepadatan, <code>Del</code> hapus.
          </p>
        </div>
      </div>
      <div class="modal-footer">
        <button class="btn btn-primary" data-close>Selesai</button>
      </div>
    </div>
  `;

  const close = () => backdrop.remove();
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) close();
  });
  backdrop.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', close));

  const wireToggle = (selector: string, key: 'soundEnabled' | 'snapToGrid' | 'showFlowOverlay') => {
    const sw = backdrop.querySelector<HTMLButtonElement>(selector)!;
    sw.addEventListener('click', () => {
      local[key] = !local[key];
      sw.setAttribute('aria-checked', String(local[key]));
      onUpdate({ [key]: local[key] });
    });
  };
  wireToggle('[data-sound]', 'soundEnabled');
  wireToggle('[data-snap]', 'snapToGrid');
  wireToggle('[data-overlay]', 'showFlowOverlay');

  parent.appendChild(backdrop);
}

function openConfirmDeleteModal(
  parent: HTMLElement,
  worldName: string,
  onConfirm: () => void,
): void {
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  backdrop.innerHTML = `
    <div class="modal-card glass-strong" style="max-width:400px;" role="dialog" aria-modal="true">
      <div class="modal-header">
        <h3>Hapus Dunia?</h3>
        <button class="btn btn-subtle btn-icon" data-close aria-label="Tutup">${ICONS.close}</button>
      </div>
      <div class="modal-body">
        <p style="margin:0;color:var(--ink-secondary);">
          Dunia <strong>${escapeHtml(worldName)}</strong> akan dihapus secara permanen dari perangkat ini.
        </p>
      </div>
      <div class="modal-footer">
        <button class="btn btn-subtle" data-close>Batal</button>
        <button class="btn btn-danger-soft" data-confirm>${ICONS.trash}<span>Ya, Hapus</span></button>
      </div>
    </div>
  `;
  const close = () => backdrop.remove();
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) close();
  });
  backdrop.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', close));
  backdrop.querySelector('[data-confirm]')!.addEventListener('click', () => {
    close();
    onConfirm();
  });
  parent.appendChild(backdrop);
}

function formatRelativeDate(ts: number): string {
  const diffMin = Math.floor((Date.now() - ts) / 60000);
  if (diffMin < 1) return 'Baru saja';
  if (diffMin < 60) return `${diffMin} mnt lalu`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} jam lalu`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return `${diffDay} hari lalu`;
  return new Date(ts).toLocaleDateString('id-ID', { day: 'numeric', month: 'short' });
}

import {
  EphemeralClassroomSession,
  createPkceChallenge,
  createPkceVerifier,
  fetchActiveCourses,
  publishPdfToClassroom,
  type ClassroomCourse,
} from '../classroom/session';
import { exportDocumentToPdfBytes } from '../pdf/pdfService';
import { isTauriRuntime, triggerBrowserDownload } from '../storage/autosave';
import { t } from '../i18n/translations';
import { ICONS } from './icons';
import type { BoardDocument, LanguageCode } from '../engine/types';

const GOOGLE_SCOPES = [
  'https://www.googleapis.com/auth/classroom.courses.readonly',
  'https://www.googleapis.com/auth/classroom.courseworkmaterials',
  'https://www.googleapis.com/auth/drive.file',
  'email',
].join(' ');

export function openClassroomModal(
  container: HTMLElement,
  doc: BoardDocument,
  lang: LanguageCode,
  session: EphemeralClassroomSession,
  onToast: (msg: string) => void,
  pdfEvaluationNotice?: string,
): void {
  let printFriendlyWhite = true;
  let courses: ClassroomCourse[] = [];
  let selectedCourseId: string | null = null;
  let statusText = '';
  let busy = false;
  let askingClientId = false;

  const getStoredClientId = () =>
    (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined) ||
    localStorage.getItem('opennote_google_client_id') ||
    localStorage.getItem('opennode_google_client_id') ||
    '';

  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';

  const close = () => backdrop.remove();
  backdrop.addEventListener('pointerdown', (e) => {
    if (e.target === backdrop) close();
  });

  async function buildPdfBytes(): Promise<{ fileName: string; bytes: Uint8Array }> {
    const stamp = new Date().toISOString().slice(0, 16).replace('T', '_').replace(':', '-');
    const fileName = `OpenNote_${stamp}.pdf`;
    const bytes = await exportDocumentToPdfBytes(doc, {
      printFriendlyWhite,
      evaluationNotice: pdfEvaluationNotice,
    });
    return { fileName, bytes };
  }

  async function handleQuickExportAndOpen(): Promise<void> {
    if (busy) return;
    busy = true;
    render();
    try {
      const { fileName, bytes } = await buildPdfBytes();
      if (isTauriRuntime()) {
        const { invoke } = await import('@tauri-apps/api/core');
        await invoke('save_pdf_and_open_classroom', {
          fileName,
          pdfBytes: Array.from(bytes),
        });
      } else {
        triggerBrowserDownload(bytes, fileName, 'application/pdf');
        window.open('https://classroom.google.com', '_blank', 'noopener');
      }
      close();
    } catch (err) {
      statusText = String(err);
      busy = false;
      render();
    }
  }

  async function loadTeacherCourses(): Promise<void> {
    if (!session.accessToken) return;
    try {
      courses = await fetchActiveCourses(session.accessToken);
      if (courses.length > 0 && !selectedCourseId) {
        selectedCourseId = courses[0].id;
      }
      render();
    } catch (err) {
      statusText = String(err);
      render();
    }
  }

  async function handleGoogleSignIn(): Promise<void> {
    const activeClientId = getStoredClientId();
    if (!activeClientId) {
      askingClientId = true;
      render();
      return;
    }
    if (!isTauriRuntime()) {
      statusText = 'Direct OAuth requires Tauri desktop runtime + Client ID.';
      render();
      return;
    }

    busy = true;
    render();
    try {
      const verifier = createPkceVerifier();
      const challenge = await createPkceChallenge(verifier);
      const { invoke } = await import('@tauri-apps/api/core');
      const tokenRes = await invoke<{ access_token: string; email?: string }>(
        'google_oauth_pkce_login',
        {
          clientId: activeClientId,
          codeVerifier: verifier,
          codeChallenge: challenge,
          scopes: GOOGLE_SCOPES,
        },
      );
      session.setToken(tokenRes.access_token, tokenRes.email ?? null);
      busy = false;
      await loadTeacherCourses();
    } catch (err) {
      busy = false;
      statusText = String(err);
      render();
    }
  }

  async function handleDirectPublish(): Promise<void> {
    if (!session.accessToken || !selectedCourseId || busy) return;
    busy = true;
    render();
    try {
      const { fileName, bytes } = await buildPdfBytes();
      const title = `${doc.title} (${new Date().toLocaleDateString()})`;
      await publishPdfToClassroom(
        session.accessToken,
        selectedCourseId,
        fileName,
        title,
        bytes,
      );
      onToast(t(lang, 'classroomPublishedOk'));
      close();
    } catch (err) {
      busy = false;
      statusText = String(err);
      render();
    }
  }

  function render(): void {
    backdrop.innerHTML = `
      <div class="modal-card">
        <div class="modal-header">
          <h3 class="modal-title">${ICONS.classroom} ${t(lang, 'classroomSend')}</h3>
          <button class="close-icon-btn" data-action="close">✕</button>
        </div>

        <label style="display:flex;align-items:center;gap:10px;font-size:13.5px;margin-bottom:14px;cursor:pointer;">
          <input type="checkbox" id="chk-print-friendly" ${printFriendlyWhite ? 'checked' : ''} style="width:20px;height:20px;accent-color:#10b981;" />
          <span>${t(lang, 'classroomPrintFriendly')}</span>
        </label>

        <div style="padding:14px;border-radius:14px;background:rgba(255,255,255,0.04);border:1px solid rgba(255,255,255,0.1);">
          <div style="font-size:13px;color:#cbd5e1;margin-bottom:8px;">${t(lang, 'classroomQuickDesc')}</div>
          <button class="primary-cta-btn" data-action="quick-classroom" ${busy ? 'disabled' : ''}>
            🎓 ${t(lang, 'classroomQuickBtn')}
          </button>
        </div>

        <div style="margin-top:16px;padding-top:14px;border-top:1px solid rgba(255,255,255,0.1);">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
            <span style="font-size:13px;font-weight:700;color:#e2e8f0;">${t(lang, 'classroomDirectTitle')}</span>
            ${
              session.isAuthenticated
                ? `<button class="secondary-cta-btn" data-action="logout" style="min-height:36px;font-size:12px;">
                     ${t(lang, 'classroomSignOut')} (${session.remainingMinutes}m)
                   </button>`
                : `<button class="secondary-cta-btn" data-action="signin" ${busy ? 'disabled' : ''}>
                     ${t(lang, 'classroomSignIn')}
                   </button>`
            }
          </div>

          ${
            session.isAuthenticated
              ? `
                <div class="course-list">
                  ${courses
                    .map(
                      (c) => `
                    <button class="course-card ${c.id === selectedCourseId ? 'selected' : ''}" data-course="${c.id}">
                      ${c.name}${c.section ? ` · ${c.section}` : ''}
                    </button>`,
                    )
                    .join('')}
                </div>
                <button class="primary-cta-btn" data-action="publish" ${!selectedCourseId || busy ? 'disabled' : ''}>
                  📤 ${t(lang, 'classroomPublishBtn')}
                </button>
              `
              : ''
          }

          ${
            askingClientId
              ? `<div style="display:flex;gap:6px;margin-top:10px;">
                   <input type="text" data-cid-input placeholder="Google OAuth Desktop Client ID"
                     style="flex:1;padding:8px 10px;border-radius:9px;border:1.5px solid var(--on-gold);background:rgba(0,20,45,0.9);color:#fff;font-size:12.5px;outline:none;" />
                   <button type="button" class="secondary-cta-btn" data-cid-save style="min-height:38px;">✓</button>
                 </div>`
              : ''
          }

          <div class="guard-banner">🔒 ${t(lang, 'classroomAutoLogoutNote')}</div>
          ${statusText ? `<div style="margin-top:8px;color:#f87171;font-size:12px;">${statusText}</div>` : ''}
        </div>
      </div>
    `;

    backdrop.querySelector('[data-action="close"]')?.addEventListener('click', close);
    backdrop.querySelector('#chk-print-friendly')?.addEventListener('change', (ev) => {
      printFriendlyWhite = (ev.target as HTMLInputElement).checked;
    });
    backdrop
      .querySelector('[data-action="quick-classroom"]')
      ?.addEventListener('click', () => void handleQuickExportAndOpen());
    backdrop
      .querySelector('[data-action="signin"]')
      ?.addEventListener('click', () => void handleGoogleSignIn());
    backdrop.querySelector('[data-cid-save]')?.addEventListener('click', () => {
      const val = backdrop.querySelector<HTMLInputElement>('[data-cid-input]')?.value?.trim() ?? '';
      if (!val) return;
      localStorage.setItem('opennote_google_client_id', val);
      localStorage.setItem('opennode_google_client_id', val);
      askingClientId = false;
      void handleGoogleSignIn();
    });
    backdrop.querySelector('[data-action="logout"]')?.addEventListener('click', () => {
      session.logout();
      courses = [];
      selectedCourseId = null;
      render();
    });
    backdrop.querySelectorAll<HTMLButtonElement>('[data-course]').forEach((btn) => {
      btn.addEventListener('click', () => {
        selectedCourseId = btn.dataset.course ?? null;
        render();
      });
    });
    backdrop
      .querySelector('[data-action="publish"]')
      ?.addEventListener('click', () => void handleDirectPublish());
  }

  render();
  container.appendChild(backdrop);
  if (session.isAuthenticated) {
    void loadTeacherCourses();
  }
}

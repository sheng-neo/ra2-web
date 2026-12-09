import { useEffect, useState } from 'react';
import { alertHits } from '../core/alert';
import { thirdTab, type Features } from '../core/features';
import { htmlLang, langOrDefault, type Lang } from '../core/i18n';
import type { Profile } from '../core/types';
import { GuideSheet } from './components/GuideSheet';
import { InputBar } from './components/InputBar';
import { DEFAULT_CONTACT, PrivacyPolicy } from './components/PrivacyPolicy';
import { ReadingSheet } from './components/ReadingSheet';
import { Sheets } from './components/Sheets';
import { TriageModal } from './components/TriageModal';
import { Toast } from './components/ui';
import { hasCopingCard } from './content/coping';
import { Ask } from './screens/Ask';
import { Me } from './screens/Me';
import { Onboarding } from './screens/Onboarding';
import { Today } from './screens/Today';
import { Trends } from './screens/Trends';
import { updateProfile } from './actions';
import { features } from './features';
import { I18nProvider, translate, useT } from './i18n';
import { flushPendingFocusRestore } from './modal';
import { setUi, useUi, type UiState } from './store';
import { useDerived, useNow, useProfile, useRecords } from './useData';

const TABS = ['today', 'trends', 'ask', 'me'] as const;
type Tab = (typeof TABS)[number];

/**
 * Computes which modal layers are genuinely rendered for the current UI state and build flags.
 * Background content may only be marked `inert` / `aria-hidden` when a visible modal actually exists.
 */
export function visibleModals(
  ui: Pick<UiState, 'triage' | 'sheet' | 'coping' | 'guide' | 'localSheets'>,
  f: Pick<Features, 'foodAndProtein' | 'workouts' | 'copingCards' | 'triageDetailCards' | 'guideWarningSigns'>,
  copingExists: (id: string) => boolean,
) {
  const privacyOpen = ui.sheet === 'privacy';
  const sheetOpen =
    privacyOpen ||
    ui.sheet === 'dose' ||
    ui.sheet === 'weight' ||
    ui.sheet === 'symptom' ||
    (f.foodAndProtein && ui.sheet === 'food') ||
    (f.workouts && ui.sheet === 'workout');
  const copingOpen = Boolean(f.copingCards && ui.coping && copingExists(ui.coping));
  const triageOpen = Boolean(ui.triage && alertHits(ui.triage.hits, f.triageDetailCards).length > 0);
  const guideOpen = Boolean(f.guideWarningSigns && ui.guide);
  const hasModal = sheetOpen || copingOpen || triageOpen || guideOpen || ui.localSheets > 0;
  const sheetObscured = triageOpen || guideOpen || privacyOpen;
  return { privacyOpen, sheetOpen, copingOpen, triageOpen, guideOpen, hasModal, sheetObscured };
}

/**
 * `bootLang` is the language of the saved profile, read before the first render (see main.tsx).
 * It is only used until the profile itself has loaded.
 */
export function App({ bootLang }: { bootLang: Lang }) {
  const profile = useProfile();
  if (profile === undefined) return <div className="loading">{translate(bootLang, 'app.loading')}</div>;
  if (profile === null || profile.onboardedAt === null) return <Onboarding existing={profile} />;
  return <Screens profile={profile} />;
}

/** The app for a profile that has finished setup. The interface language comes from that profile. */
export function Screens({ profile }: { profile: Profile }) {
  // A profile saved before the language field existed stays Chinese (see profileLang in core/i18n.ts).
  return (
    <I18nProvider lang={langOrDefault(profile)}>
      <Main profile={profile} />
    </I18nProvider>
  );
}

function Main({ profile }: { profile: Profile }) {
  const t = useT();
  const [tab, setTab] = useState<Tab>('today');
  const now = useNow();
  const rec = useRecords();
  const d = useDerived(profile, rec, now);
  const ui = useUi();
  const { privacyOpen, triageOpen, guideOpen, hasModal, sheetObscured } = visibleModals(
    ui,
    {
      foodAndProtein: features.foodAndProtein,
      workouts: features.workouts,
      copingCards: features.copingCards,
      triageDetailCards: features.triageDetailCards,
      guideWarningSigns: features.guideWarningSigns,
    },
    features.copingCards ? hasCopingCard : () => false,
  );

  useEffect(() => {
    document.documentElement.classList.toggle('large', profile.largeText);
  }, [profile.largeText]);

  useEffect(() => {
    flushPendingFocusRestore();
  }, [hasModal, sheetObscured]);

  return (
    <div className="app" lang={htmlLang(t.lang)}>
      <div className="app-content" aria-hidden={hasModal || undefined} inert={hasModal || undefined}>
        <main>
          {tab === 'today' && <Today profile={profile} d={d} now={now} onOpenTrends={() => setTab('trends')} onOpenMe={() => setTab('me')} />}
          {tab === 'trends' && <Trends profile={profile} d={d} rec={rec} now={now} />}
          {tab === 'ask' && <Ask profile={profile} />}
          {tab === 'me' && <Me profile={profile} d={d} onRedoSetup={() => void updateProfile({ onboardedAt: null })} />}
        </main>
        {/* On the third tab the dock is the note box for typing a question. Without the note box it has no use there. */}
        {(tab === 'today' || (tab === 'ask' && features.freeTextNote)) && <InputBar profile={profile} d={d} />}
        <nav className="tabs">
          {TABS.map((id) => (
            <button key={id} type="button" className={tab === id ? 'on' : ''} aria-current={tab === id ? 'page' : undefined} onClick={() => setTab(id)}>
              {t(id === 'ask' ? `tab.${thirdTab(features)}` : `tab.${id}`)}
            </button>
          ))}
        </nav>
      </div>
      {/* Toast sits above sheets (z-index 30 > 20) so Undo stays reachable while FoodSheet stays open, and hides behind alerts/guide (40/50). */}
      <div className="sheets-layer" aria-hidden={sheetObscured || undefined} inert={sheetObscured || undefined}>
        <Sheets profile={profile} d={d} />
        <div id="modal-host" />
        <Toast />
      </div>
      {privacyOpen && (
        <ReadingSheet title={t('privacy.title')} onClose={() => setUi({ sheet: null })} obscured={triageOpen || guideOpen}>
          <PrivacyPolicy t={t} email={import.meta.env.VITE_CONTACT_EMAIL || DEFAULT_CONTACT} />
        </ReadingSheet>
      )}
      <TriageModal profile={profile} />
      {features.guideWarningSigns && <GuideSheet profile={profile} />}
    </div>
  );
}
